import { z } from 'zod';
import { DocumentExtraction } from './schemas.js';

export const SYSTEM_PROMPT = `You classify and extract data from business documents dropped into a customer's folder by an energy-management company in Belgium (documents are in Dutch, French, English or German).
Classify the document type and industry, then fill ONLY the block matching the type (contract/offer → contract; invoice/credit_note → invoice; advance_payment → advance; receipt → receipt; bank_statement → bankStatement; asset_nameplate/installation_picture/asset_guarantee → asset). Leave other blocks null.
Rules:
- Copy numbers exactly as printed; convert decimal commas to points. Amounts in EUR. Dates ISO YYYY-MM-DD.
- Never invent a value. Unknown → null, and add a warning if it matters (e.g. no end date on a contract).
- Price formulas: split into components. "0,1 × Belpex + 1,2 c€/kWh" → kind=indexed, index=BELPEX, coefficient=0.1, adder=1.2, unit=EUR/kWh ... only when the unit arithmetic is unambiguous; otherwise copy into formula and add a warning.
- Notice periods in days (1 month = 30, 3 months = 90).
- EAN codes are 18 digits starting with 54.
- confidence: your honest probability (0..1) that docType and the key figures are right.`;

export const JSON_SCHEMA = z.toJSONSchema(DocumentExtraction, { target: 'draft-7' });

export const hintsText = (h = {}) =>
  `File name: ${h.fileName || 'unknown'}\nCustomer folder: ${h.customerName || 'unknown'}\nFolder path: ${h.folderPath || ''}\nClassify and extract.`;

export function parseExtraction(text) {
  let json;
  try { json = JSON.parse(text); } catch { throw new ExtractionError('Model output was not JSON', 'invalid_json'); }
  const parsed = DocumentExtraction.safeParse(json);
  if (!parsed.success) throw new ExtractionError(`Schema mismatch: ${parsed.error.issues[0]?.path?.join('.')} ${parsed.error.issues[0]?.message}`, 'schema');
  return parsed.data;
}

export class ExtractionError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}
