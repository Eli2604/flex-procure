import { z } from 'zod';
import { DocumentExtraction, buildExtractionSchema } from './schemas.js';
import { enabledCategories, categoryInstructions } from '../catalog/categories.js';

export const SYSTEM_PROMPT = `You classify and extract data from business documents dropped into a customer's folder by an energy-management company in Belgium (documents are in Dutch, French, English or German).
Classify the document category (docType) and industry, then fill ONLY the block matching the category (contract/offer → contract; invoice/credit_note → invoice; advance_payment → advance; receipt → receipt; bank_statement → bankStatement; works_quote → works; equipment_quote → equipment; asset_nameplate/installation_picture/asset_guarantee → asset). Leave other blocks null.
Rules:
- Copy numbers exactly as printed; convert decimal commas to points. Amounts in EUR. Dates ISO YYYY-MM-DD.
- Never invent a value. Unknown → null, and add a warning if it matters (e.g. no end date on a contract).
- Price formulas: split into components. "0,1 × Belpex + 1,2 c€/kWh" → kind=indexed, index=BELPEX, coefficient=0.1, adder=1.2, unit=EUR/kWh ... only when the unit arithmetic is unambiguous; otherwise copy into formula and add a warning.
- Notice periods: as printed. In months ("3 maanden", "3 months") → contract.noticePeriodMonths; in days or weeks → contract.noticePeriodDays (weeks × 7). Never convert months to days.
- Contract duration: endDate only when a date is printed; the term ("for 3 years", "looptijd 36 maanden") → contract.termMonths; each tacit renewal period → contract.renewalTermMonths.
- EAN codes are 18 digits starting with 54.
- For contracts and offers, list EVERY clause of commercial or legal consequence in contract.clauses — volume commitments and tolerance bands, exclusivity, renewal, notice, termination and its fees, price changes and indexation, caps, liability, penalties, payment terms, guarantees, assignment, governing law, disputes, force majeure, confidentiality, audit — one entry per clause, with the article number, a verbatim excerpt (≤ 400 characters) and a one-sentence plain summary. Do not merge different clauses into one entry.
- Works and equipment quotes: list their clauses too (works.clauses / equipment.clauses): advance payment and payment schedule, warranty, delivery or start date commitment and delay penalties, price revision before delivery, liability, acceptance.
- Invoices: one entry per printed line in invoice.lines (do not total lines up yourself).
- confidence: your honest probability (0..1) that docType and the key figures are right.`;

export const JSON_SCHEMA = z.toJSONSchema(DocumentExtraction, { target: 'draft-7' });

let active = null;
/** Schema + instructions for the currently enabled categories (rebuilt when they change). */
export async function activeSchema() {
  const cats = await enabledCategories();
  const sig = JSON.stringify(cats.map((c) => [c.key, c.label, c.description, c.fields]));
  if (active?.sig === sig) return active;
  const schema = buildExtractionSchema(cats.map((c) => c.key));
  active = {
    sig, schema, categories: cats,
    jsonSchema: z.toJSONSchema(schema, { target: 'draft-7' }),
    prompt: `${SYSTEM_PROMPT}\n\n${categoryInstructions(cats)}`,
  };
  return active;
}

export const hintsText = (h = {}) =>
  `File name: ${h.fileName || 'unknown'}\nCustomer folder: ${h.customerName || 'unknown'}\nFolder path: ${h.folderPath || ''}\nClassify and extract.`;

export function parseExtraction(text, schema = DocumentExtraction) {
  let json;
  try { json = JSON.parse(text); } catch { throw new ExtractionError('Model output was not JSON', 'invalid_json'); }
  // Older/partial outputs may omit the newer optional arrays; default them.
  if (json && typeof json === 'object') {
    json.customFields ??= [];
    json.works ??= null;
    if (json.contract && !Array.isArray(json.contract.clauses)) json.contract.clauses = [];
    if (json.contract) { json.contract.termMonths ??= null; json.contract.noticePeriodMonths ??= null; }
    for (const k of ['works', 'equipment']) if (json[k] && !Array.isArray(json[k].clauses)) json[k].clauses = [];
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new ExtractionError(`Schema mismatch: ${parsed.error.issues[0]?.path?.join('.')} ${parsed.error.issues[0]?.message}`, 'schema');
  return parsed.data;
}

export class ExtractionError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}
