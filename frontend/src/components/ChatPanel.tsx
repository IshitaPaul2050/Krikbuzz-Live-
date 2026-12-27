import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send } from 'lucide-react';
import { api, ApiError } from '../api';
import type { ChatMessageDto, PublicUser } from '../types';

interface ChatPanelProps {
  matchId: string;
  messages: ChatMessageDto[];
  user: PublicUser | null;
  onRequireAuth: () => void;
  onSent: (msg: ChatMessageDto) => void;
}

export function ChatPanel({ matchId, messages, user, onRequireAuth, onSent }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (streamRef.current) {
      streamRef.current.scrollTop = streamRef.current.scrollHeight;
    }
  }, [messages.length]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setError(null);
    try {
      const { message } = await api.postChat(matchId, trimmed);
      onSent(message);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setError(`Blocked by AI moderation: ${err.message}`);
        } else if (err.status === 429) {
          setError(`Slow down! Limit is 5 messages per 10s. Retry in ${err.retryAfter ?? 3}s.`);
        } else {
          setError(err.message);
        }
      } else {
        setError('Could not send message.');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="panel-body">
      <div className="chat-stream" ref={streamRef} aria-live="polite" aria-label="Fan chat messages">
        {messages.length === 0 ? (
          <div className="empty-state">
            Stadium is quiet right now — drop the first cheer!
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="chat-bubble">
              <div className="chat-author">
                <span>{m.userName}</span>
                <span className="chat-time tabular">
                  {new Date(m.createdAt.replace(' ', 'T') + (m.createdAt.endsWith('Z') ? '' : 'Z')).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              <div>{m.text}</div>
            </div>
          ))
        )}
      </div>

      <form onSubmit={handleSend} style={{ display: 'flex', gap: 8 }}>
        <label htmlFor="chat-input" className="sr-only">
          Send a chat message
        </label>
        <input
          id="chat-input"
          className="input"
          type="text"
          maxLength={500}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'Cheer with fellow fans…' : 'Sign in to join fan chat'}
          disabled={sending}
        />
        <button type="submit" className="btn btn-primary" disabled={sending} aria-label="Send message">
          <Send size={16} />
        </button>
      </form>

      <div className="small muted" style={{ marginTop: 6 }}>
        AI-moderated · Max 5 messages / 10 seconds
      </div>

      {error && (
        <div className="inline-msg msg-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
