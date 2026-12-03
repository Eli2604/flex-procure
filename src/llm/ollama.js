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
import { z } from 'zod';
import { activeSchema, parseExtraction, hintsText, ExtractionError } from './common.js';
import { categoryInstructions } from '../catalog/categories.js';
import { DocumentExtraction } from './schemas.js';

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

  // Two short calls instead of one large one. Measured on CPU: the full
  // all-types schema (~12 KB) did not finish in 15 minutes with llama3.2, while a
  // small type-specific schema answered in ~40 s — constrained decoding has to
  // emit every field of the schema, including all the null blocks.
  const active = await activeSchema();
  const head = await chat(model, z.toJSONSchema(active.schema.pick({
    docType: true, industry: true, confidence: true, title: true, summary: true, documentDate: true,
  }), { target: 'draft-7' }), `Classify this business document from a Belgian energy-management customer. Reply with the JSON only.
documentDate as YYYY-MM-DD or null. confidence = your honest probability 0..1 that docType is right.
${categoryInstructions(active.categories)}`, message);
  const block = BLOCK_FOR[head.docType];
  const cat = active.categories.find((c) => c.key === head.docType);
  const wantsCustom = (cat?.fields || []).length > 0;
  let body = {};
  if (block || wantsCustom) {
    const shape = { parties: DocumentExtraction.shape.parties, siteHints: DocumentExtraction.shape.siteHints, warnings: DocumentExtraction.shape.warnings };
    if (block) shape[block] = BLOCK_SCHEMAS[block];
    if (wantsCustom) shape.customFields = DocumentExtraction.shape.customFields;
    body = await chat(model, z.toJSONSchema(z.object(shape), { target: 'draft-7' }),
      `${active.prompt}\nThe document is a ${head.docType} (${head.industry}).${block ? ` Fill "${block}".` : ''}${wantsCustom ? ' Fill customFields.' : ''}`, message);
  }
  const assembled = {
    language: null, parties: [], siteHints: [], warnings: [], customFields: [],
    contract: null, invoice: null, advance: null, receipt: null, bankStatement: null, asset: null, works: null, equipment: null,
    ...head, ...body,
  };
  return { extraction: parseExtraction(JSON.stringify(assembled), active.schema), model: `ollama:${model}` };
}

const BLOCK_FOR = {
  contract: 'contract', offer: 'contract', invoice: 'invoice', credit_note: 'invoice', advance_payment: 'advance',
  receipt: 'receipt', bank_statement: 'bankStatement', works_quote: 'works', equipment_quote: 'equipment',
  asset_nameplate: 'asset', installation_picture: 'asset', asset_guarantee: 'asset',
};
// The non-null inner schema of each block (the full schema has them `.nullable()`).
const BLOCK_SCHEMAS = Object.fromEntries(Object.values(BLOCK_FOR).map((b) => [b, DocumentExtraction.shape[b].unwrap()]));

async function chat(model, format, system, message) {
  let res;
  try {
    res = await fetch(`${config.ollama.url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, stream: false, format,
        options: { temperature: 0, num_ctx: config.ollama.numCtx },
        messages: [{ role: 'system', content: system }, message],
      }),
      signal: AbortSignal.timeout(config.ollama.timeoutMs),
    });
  } catch (e) {
    throw new ExtractionError(`Ollama unreachable or too slow: ${e.message}`, 'unavailable');
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ExtractionError(`Ollama ${res.status}: ${body.slice(0, 200)}`, res.status === 404 ? 'model_missing' : 'unavailable');
  }
  const out = await res.json();
  try { return JSON.parse(out.message?.content || ''); } catch { throw new ExtractionError('Ollama output was not JSON', 'invalid_json'); }
}
