import { z } from 'zod';

export const matchIdParamSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

export const ballsQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

export const simulateBodySchema = z
  .object({
    action: z.enum(['step', 'start', 'stop']).default('step'),
    count: z.coerce.number().int().min(1).max(50).default(1),
  })
  .default({ action: 'step', count: 1 });

export type MatchIdParams = z.infer<typeof matchIdParamSchema>;
export type BallsQuery = z.infer<typeof ballsQuerySchema>;
export type SimulateBody = z.infer<typeof simulateBodySchema>;
