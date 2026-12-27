import type { LlmClient } from './llmClient.js';

export interface ModerationVerdict {
  allowed: boolean;
  reason: string | null;
  source: 'rule' | 'llm' | 'clean';
}

const ABUSIVE_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(kill\s+you|kill\s+yourself|kys|go\s+die|murder\s+you|i\s+will\s+hurt\s+you)\b/i,
    reason: 'Threats or encouragement of self-harm are not allowed.',
  },
  {
    pattern: /\b(fuck(ing|er|ed|s)?|motherfucker|shithead|asshole|bitch(es)?|bastard(s)?|cunt|dickhead|slut|whore|retard(ed)?|idiot|moron|stupid\s+jerk)\b/i,
    reason: 'Abusive language or personal insults are not allowed.',
  },
  {
    pattern: /\b(scam|free\s+crypto|double\s+your\s+money|guaranteed\s+fix|match\s+fixing\s+tips)\b/i,
    reason: 'Spam or scam promotions are not allowed.',
  },
  {
    pattern: /\b(hate\s+(indians|australians|muslims|hindus|christians|blacks|whites)|go\s+back\s+to\s+your\s+country)\b/i,
    reason: 'Hate speech is not allowed.',
  },
  {
    pattern: /(.)\1{11,}/i,
    reason: 'Repeated character spam is not allowed.',
  },
];

export class ModerationService {
  constructor(private readonly llm: LlmClient) {}

  async moderate(text: string): Promise<ModerationVerdict> {
    const normalized = text.trim();

    // Fast deterministic safety check catches blatant abuse, threats, hate, and spam immediately.
    for (const rule of ABUSIVE_PATTERNS) {
      if (rule.pattern.test(normalized)) {
        return { allowed: false, reason: rule.reason, source: 'rule' };
      }
    }

    // Secondary LLM moderation pass when an external LLM provider is configured.
    if (this.llm.isExternal) {
      const raw = await this.llm.complete({
        system:
          'You are a strict live sports chat moderator. Flag harassment, slurs, profanity, hate speech, threats, sexual content, or scam spam. Normal passionate cricket banter like "what a shot!", "Kohli is on fire", "horrible drop", or "India will crush it" is ALLOWED. Respond ONLY with JSON: {"allowed": boolean, "reason": string|null}.',
        user: `Moderate this fan chat message:\n${JSON.stringify(normalized)}`,
        maxTokens: 80,
        temperature: 0,
        jsonMode: true,
      });

      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { allowed?: unknown; reason?: unknown };
          if (typeof parsed.allowed === 'boolean') {
            return {
              allowed: parsed.allowed,
              reason:
                parsed.allowed
                  ? null
                  : typeof parsed.reason === 'string' && parsed.reason.trim()
                    ? parsed.reason.trim()
                    : 'Message violated community chat guidelines.',
              source: 'llm',
            };
          }
        } catch {
          // If LLM returned malformed JSON, trust the rule pass rather than blocking valid fans.
        }
      }
    }

    return { allowed: true, reason: null, source: 'clean' };
  }
}
