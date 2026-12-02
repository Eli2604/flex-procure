// Ollama provider — the EMS stack's own `ollama` container, reached over the EMS
// network. Documents never leave the NAS on this path.
//
// Ollama takes text and images, not PDFs, so a PDF is reduced to its text layer
// first (unpdf). A PDF without a usable text layer is a scan; that is reported
// as `needs_vision` and the router decides (Claude, or Review).
//
// Structured output: Ollama's `format` accepts a JSON schema and constrains
// decoding to it, the same contract as Claude's output_config.format.

import { extractText, getDocumentProxy } from 'unpdf';
import { config } from '../config.js';
import { SYSTEM_PROMPT, JSON_SCHEMA, parseExtraction, hintsText, ExtractionError } from './common.js';

const MIN_CHARS_PER_PAGE = 200;

export async function pdfToText(buf) {
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { totalPages, text } = await extractText(pdf, { mergePages: true });
  return { pages: totalPages, text: String(text || '').replace(/[ \t]+\n/g, '\n').trim() };
}

export async function ollamaAvailable() {
  if (!config.ollama.url) return false;
  try {
    const r = await fetch(`${config.ollama.url}/api/tags`, { signal: AbortSignal.timeout(3000) });
    return r.ok;
  } catch { return false; }
}

export async function extractWithOllama(buf, mime, hints = {}) {
  let model = config.ollama.textModel;
  const message = { role: 'user', content: '' };
  if (mime === 'application/pdf') {
    const { pages, text } = await pdfToText(buf);
    if (text.length < MIN_CHARS_PER_PAGE * Math.max(1, Math.min(pages, 3))) {
      throw new ExtractionError(`PDF has no usable text layer (${text.length} chars over ${pages} pages) — scanned`, 'needs_vision');
    }
    message.content = `${hintsText(hints)}\n\n--- DOCUMENT TEXT (${pages} pages) ---\n${text}`;
  } else if (/^image\//.test(mime)) {
    if (!config.ollama.visionModel) throw new ExtractionError('No Ollama vision model configured', 'needs_vision');
    model = config.ollama.visionModel;
    message.content = hintsText(hints);
    message.images = [buf.toString('base64')];
  } else {
    message.content = `${hintsText(hints)}\n\n--- DOCUMENT TEXT ---\n${buf.toString('utf8')}`;
  }

  let res;
  try {
    res = await fetch(`${config.ollama.url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, stream: false, format: JSON_SCHEMA,
        options: { temperature: 0, num_ctx: config.ollama.numCtx },
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, message],
      }),
      signal: AbortSignal.timeout(config.ollama.timeoutMs),
    });
  } catch (e) {
    throw new ExtractionError(`Ollama unreachable: ${e.message}`, 'unavailable');
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ExtractionError(`Ollama ${res.status}: ${body.slice(0, 200)}`, res.status === 404 ? 'model_missing' : 'unavailable');
  }
  const out = await res.json();
  return { extraction: parseExtraction(out.message?.content || ''), model: `ollama:${model}` };
}
