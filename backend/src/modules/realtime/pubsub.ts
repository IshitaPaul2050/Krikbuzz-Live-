import { EventEmitter } from 'node:events';

export type PubSubHandler = (message: string) => void;

/**
 * Abstraction for fanning out realtime match events across 1 or N server instances.
 * Default is LocalPubSub; set REDIS_URL to plug in Redis pub/sub (G1).
 */
export interface RealtimePubSub {
  readonly mode: 'local' | 'redis';
  publish(channel: string, message: string): Promise<void>;
  subscribe(channel: string, handler: PubSubHandler): () => void;
  close(): Promise<void>;
}

export class LocalPubSub implements RealtimePubSub {
  readonly mode = 'local' as const;
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  async publish(channel: string, message: string): Promise<void> {
    this.emitter.emit(channel, message);
  }

  subscribe(channel: string, handler: PubSubHandler): () => void {
    this.emitter.on(channel, handler);
    return () => {
      this.emitter.off(channel, handler);
    };
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}

interface MinimalRedisClient {
  publish(channel: string, message: string): Promise<number>;
  subscribe(channel: string, listener: (message: string) => void): Promise<void>;
  unsubscribe(channel: string): Promise<void>;
  quit(): Promise<unknown>;
  connect(): Promise<unknown>;
}

/**
 * Optional Redis pub/sub adapter for scaling WebSocket hubs across multiple instances.
 * Uses a dynamic import of `redis` so single-node deployments have zero extra dependency cost.
 */
export class RedisPubSub implements RealtimePubSub {
  readonly mode = 'redis' as const;
  private readonly listeners = new Map<string, Set<PubSubHandler>>();

  private constructor(
    private readonly publisher: MinimalRedisClient,
    private readonly subscriber: MinimalRedisClient
  ) {}

  static async create(redisUrl: string): Promise<RedisPubSub> {
    const moduleName = 'redis';
    const redisMod = (await import(moduleName)) as {
      createClient: (options: { url: string }) => MinimalRedisClient;
    };
    const publisher = redisMod.createClient({ url: redisUrl });
    const subscriber = redisMod.createClient({ url: redisUrl });
    await Promise.all([publisher.connect(), subscriber.connect()]);
    return new RedisPubSub(publisher, subscriber);
  }

  async publish(channel: string, message: string): Promise<void> {
    await this.publisher.publish(channel, message);
  }

  subscribe(channel: string, handler: PubSubHandler): () => void {
    let handlers = this.listeners.get(channel);
    if (!handlers) {
      handlers = new Set();
      this.listeners.set(channel, handlers);
      void this.subscriber.subscribe(channel, (msg) => {
        const current = this.listeners.get(channel);
        if (!current) {
          return;
        }
        for (const fn of current) {
          fn(msg);
        }
      });
    }
    handlers.add(handler);

    return () => {
      const current = this.listeners.get(channel);
      if (!current) {
        return;
      }
      current.delete(handler);
      if (current.size === 0) {
        this.listeners.delete(channel);
        void this.subscriber.unsubscribe(channel);
      }
    };
  }

  async close(): Promise<void> {
    this.listeners.clear();
    await Promise.allSettled([this.publisher.quit(), this.subscriber.quit()]);
  }
}

export async function createPubSub(redisUrl?: string): Promise<RealtimePubSub> {
  if (!redisUrl) {
    return new LocalPubSub();
  }
  try {
    return await RedisPubSub.create(redisUrl);
  } catch (error) {
    console.warn(
      '[pubsub] Could not initialize Redis pub/sub (install `redis` package and ensure Redis is running). Falling back to local pub/sub.',
      error instanceof Error ? error.message : error
    );
    return new LocalPubSub();
  }
}
