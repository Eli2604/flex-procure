// Provider router: Ollama and/or Claude (PROCURE_LLM_PROVIDER).
//
//   ollama  local only. Low confidence / failures go to Review.
//   claude  Claude only.
//   auto    (default) local first; escalate to Claude when
//           - the local model cannot read it (scan or image without a vision model, unreachable, model missing),
//           - the output does not validate against the schema,
//           - confidence is below PROCURE_ESCALATE_CONFIDENCE (default 0.75),
//           - the type is in PROCURE_ESCALATE_TYPES (default contract, offer, invoice):
//             these drive money decisions (risk, renewals, disputes) and are where a 3B
//             local model is least reliable on long formula-heavy text.
//           Without a Claude key, auto keeps the local result and lets the confidence
//           threshold send weak extractions to Review.
//
// Every attempt is recorded so the document page can say who read it and why it escalated.

import { config } from '../config.js';
import { extractWithOllama } from './ollama.js';
import { extractWithClaude, claudeAvailable } from './claude.js';
import { ExtractionError } from './common.js';

export { ExtractionError };

/** Pure decision, exported for tests. */
export function shouldEscalate({ error, extraction }, policy = config.llm) {
  if (error) return { escalate: true, reason: `${error.code || 'error'}: ${error.message}` };
  if (extraction.confidence < policy.escalateConfidence) return { escalate: true, reason: `confidence ${extraction.confidence} < ${policy.escalateConfidence}` };
  if (policy.escalateTypes.includes(extraction.docType)) return { escalate: true, reason: `${extraction.docType} is always confirmed by Claude` };
  return { escalate: false };
}

export async function extractDocument(buf, mime, hints = {}, deps = {}) {
  const local = deps.ollama || extractWithOllama;
  const remote = deps.claude || extractWithClaude;
  const hasClaude = deps.claudeAvailable ?? claudeAvailable();
  const provider = deps.provider || config.llm.provider;
  const attempts = [];

  if (provider === 'claude') {
    if (!hasClaude) throw Object.assign(new ExtractionError('No reader available: Claude is selected but ANTHROPIC_API_KEY is not set', 'no_reader'), { attempts: [] });
    const r = await remote(buf, mime, hints);
    return { ...r, attempts: [{ model: r.model, ok: true }] };
  }

  let localResult = null;
  let localError = null;
  try {
    localResult = await local(buf, mime, hints);
    attempts.push({ model: localResult.model, ok: true, confidence: localResult.extraction.confidence, docType: localResult.extraction.docType });
  } catch (e) {
    localError = e;
    attempts.push({ model: `ollama:${config.ollama.textModel}`, ok: false, error: e.message, code: e.code });
  }

  if (provider === 'ollama' || !hasClaude) {
    if (localResult) return { ...localResult, attempts };
    throw Object.assign(localError, { attempts });
  }

  const decision = shouldEscalate({ error: localError, extraction: localResult?.extraction });
  if (!decision.escalate) return { ...localResult, attempts };

  try {
    const r = await remote(buf, mime, hints);
    attempts.push({ model: r.model, ok: true, escalatedBecause: decision.reason, confidence: r.extraction.confidence });
    return { ...r, attempts };
  } catch (e) {
    attempts.push({ model: `claude:${config.claudeModel}`, ok: false, error: e.message, escalatedBecause: decision.reason });
    // Claude failed: fall back to the local reading if there was one, flagged.
    if (localResult) {
      localResult.extraction.warnings.push(`Claude confirmation failed (${e.message}); local extraction kept.`);
      return { ...localResult, attempts };
    }
    throw Object.assign(e, { attempts });
  }
}
