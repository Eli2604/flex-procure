// Classify + extract one document with Claude. PDFs and images go to the model
// as native document/image blocks — no OCR stage to maintain, and scanned
// contracts and phone photos of nameplates work the same way.
//
// Structured output (output_config.format, JSON schema from zod) makes the
// response parse as the schema; we still validate with zod because a refusal
// or max_tokens stop returns something else entirely.

import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { DocumentExtraction } from './schemas.js';
import { config } from '../config.js';

const SYSTEM = `You classify and extract data from business documents dropped into a customer's folder by an energy-management company in Belgium (documents are in Dutch, French, English or German).
Classify the document type and industry, then fill ONLY the block matching the type (contract/offer → contract; invoice/credit_note → invoice; advance_payment → advance; receipt → receipt; bank_statement → bankStatement; asset_nameplate/installation_picture/asset_guarantee → asset). Leave other blocks null.
Rules:
- Copy numbers exactly as printed; convert decimal commas to points. Amounts in EUR. Dates ISO YYYY-MM-DD.
- Never invent a value. Unknown → null, and add a warning if it matters (e.g. no end date on a contract).
- Price formulas: split into components. "0,1 × Belpex + 1,2 c€/kWh" → kind=indexed, index=BELPEX, coefficient=0.1, adder=1.2, unit=EUR/kWh ... only when the unit arithmetic is unambiguous; otherwise copy into formula and add a warning.
- Notice periods in days (1 month = 30, 3 months = 90).
- EAN codes are 18 digits starting with 54.`;

let client;
const getClient = () => (client ??= new Anthropic({ apiKey: config.anthropicApiKey || undefined }));

const JSON_SCHEMA = z.toJSONSchema(DocumentExtraction, { target: 'draft-7' });

/**
 * @param {Buffer} buf
 * @param {string} mime  application/pdf | image/png | image/jpeg | image/webp | image/gif | text/plain | text/csv | message/rfc822
 * @param {object} hints { fileName, customerName, folderPath }
 */
export async function extractDocument(buf, mime, hints = {}) {
  const content = [];
  if (mime === 'application/pdf') {
    content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') } });
  } else if (/^image\/(png|jpeg|webp|gif)$/.test(mime)) {
    content.push({ type: 'image', source: { type: 'base64', media_type: mime, data: buf.toString('base64') } });
  } else {
    content.push({ type: 'document', source: { type: 'text', media_type: 'text/plain', data: buf.toString('utf8') } });
  }
  content.push({
    type: 'text',
    text: `File name: ${hints.fileName || 'unknown'}\nCustomer folder: ${hints.customerName || 'unknown'}\nFolder path: ${hints.folderPath || ''}\nClassify and extract.`,
  });

  const response = await getClient().beta.messages.create({
    model: config.claudeModel,
    max_tokens: 16000,
    // Server-side fallback: if the primary model declines, the API re-runs the
    // request on a fallback model inside the same call instead of failing.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: config.claudeEffort, format: { type: 'json_schema', schema: JSON_SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content }],
  });

  if (response.stop_reason === 'refusal') {
    throw new ExtractionError(`Model declined (${response.stop_details?.category ?? 'unspecified'})`, 'refusal');
  }
  if (response.stop_reason === 'max_tokens') throw new ExtractionError('Extraction truncated at max_tokens', 'truncated');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let json;
  try { json = JSON.parse(text); } catch { throw new ExtractionError('Model output was not JSON', 'invalid_json'); }
  const parsed = DocumentExtraction.safeParse(json);
  if (!parsed.success) throw new ExtractionError(`Schema mismatch: ${parsed.error.issues[0]?.message}`, 'schema');
  return { extraction: parsed.data, model: response.model, usage: response.usage };
}

export class ExtractionError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}
