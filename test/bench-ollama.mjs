// Where does local extraction time go? Raw speed, then the same receipt with the
// full one-call schema vs a small type-specific schema.
import { z } from 'zod';
import { JSON_SCHEMA, SYSTEM_PROMPT } from '../src/llm/common.js';
const URL = process.env.OLLAMA_URL || 'http://ollama:11434';
const receipt = `BRICO GENT-ZUID Kasticket 0042-118833 21/11/2026
2 x Kabel XVB 3G2.5 25 m 1,35 67,50
1 x Zekering automaat 20A C 14,99
1 x Kabelgoot wit 2m 9,49
TOTAAL INCL. BTW 91,98  BTW 21% 15,96`;

async function run(label, body) {
  const t0 = Date.now();
  const r = await fetch(`${URL}/api/chat`, { method: 'POST', body: JSON.stringify({ model: 'llama3.2', stream: false, options: { temperature: 0, num_ctx: 8192 }, ...body }), signal: AbortSignal.timeout(900000) });
  const j = await r.json();
  const tps = (n, d) => (d ? (n / (d / 1e9)).toFixed(1) : '-');
  console.log(JSON.stringify({ label, wallS: Math.round((Date.now() - t0) / 1000), promptTok: j.prompt_eval_count, promptTokPerS: tps(j.prompt_eval_count, j.prompt_eval_duration), outTok: j.eval_count, outTokPerS: tps(j.eval_count, j.eval_duration), sample: String(j.message?.content || j.error || '').slice(0, 160) }));
}

await run('hello', { messages: [{ role: 'user', content: 'Say hello in five words.' }] });
console.log(JSON.stringify({ fullSchemaBytes: JSON.stringify(JSON_SCHEMA).length }));
const Small = z.object({
  docType: z.enum(['receipt', 'invoice', 'other']), vendor: z.string().nullable(), purchasedAt: z.string().nullable(),
  items: z.array(z.object({ description: z.string(), quantity: z.number().nullable(), amount: z.number().nullable() })),
  totalInclVat: z.number().nullable(), confidence: z.number(),
});
await run('receipt small schema', { format: z.toJSONSchema(Small), messages: [{ role: 'system', content: 'Extract the receipt. Numbers with decimal points.' }, { role: 'user', content: receipt }] });
await run('receipt full schema', { format: JSON_SCHEMA, messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: receipt }] });
process.exit(0);
