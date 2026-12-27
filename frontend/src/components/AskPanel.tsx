import { useState, type FormEvent } from 'react';
import { Mic, MicOff, ShieldCheck, AlertTriangle, Sparkles } from 'lucide-react';
import { api, ApiError } from '../api';
import type { AskResponseDto } from '../types';

const SUGGESTIONS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'Who took the most wickets?',
  'Last ball?',
  'Total boundaries?',
  'Extras?',
];

interface QaEntry extends AskResponseDto {
  id: number;
  question: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

interface AskPanelProps {
  matchId: string;
}

export function AskPanel({ matchId }: AskPanelProps) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaEntry[]>([]);

  async function submitQuestion(qText: string) {
    const trimmed = qText.trim();
    if (!trimmed) return;
    setAsking(true);
    setError(null);
    try {
      const res = await api.askMatch(matchId, trimmed);
      setHistory((prev) => [{ id: Date.now(), question: trimmed, ...res }, ...prev]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to answer right now.');
    } finally {
      setAsking(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(question);
  }

  function handleVoice() {
    const Recognition = getSpeechRecognition();
    if (!Recognition) {
      setError('Voice input is not supported in this browser.');
      return;
    }
    setError(null);
    const rec = new Recognition();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript ?? '';
      if (transcript) {
        setQuestion(transcript);
        void submitQuestion(transcript);
      }
    };
    rec.onerror = () => {
      setListening(false);
      setError('Could not capture voice question. Try typing instead.');
    };
    rec.onend = () => {
      setListening(false);
    };
    rec.start();
  }

  return (
    <div className="panel-body">
      <div className="chip-row" aria-label="Suggested questions">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            className="chip"
            onClick={() => void submitQuestion(s)}
            disabled={asking}
          >
            {s}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 8 }}>
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about the match
        </label>
        <input
          id="ask-input"
          className="input"
          type="text"
          maxLength={300}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, top scorer, overs, bowlers…"
          disabled={asking}
        />
        <button
          type="button"
          className={`icon-btn ${listening ? 'active' : ''}`}
          onClick={handleVoice}
          aria-label="Ask with voice"
          title="Voice Ask the Match"
          disabled={listening || asking}
        >
          {listening ? <MicOff size={16} /> : <Mic size={16} />}
        </button>
        <button type="submit" className="btn btn-primary" disabled={asking}>
          {asking ? '…' : 'Ask'}
        </button>
      </form>

      {error && (
        <div className="inline-msg msg-error" role="alert">
          {error}
        </div>
      )}

      {history.length === 0 ? (
        <div className="empty-state">
          <Sparkles size={20} style={{ marginBottom: 6, opacity: 0.7 }} aria-hidden="true" />
          <div>
            Answers come strictly from stored match data — never invented stats.
          </div>
        </div>
      ) : (
        <div className="qa-list">
          {history.map((item) => (
            <article key={item.id} className="qa-item">
              <div className="qa-question">{item.question}</div>
              <p className="qa-answer">{item.answer}</p>
              <span
                className={`pill ${item.grounded ? 'pill-scored' : 'pill-locked'}`}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                {item.grounded ? (
                  <>
                    <ShieldCheck size={12} aria-hidden="true" />
                    Verified match data
                  </>
                ) : (
                  <>
                    <AlertTriangle size={12} aria-hidden="true" />
                    Out of scope
                  </>
                )}
              </span>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
