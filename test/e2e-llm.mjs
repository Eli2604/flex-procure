// Real model extraction on generated documents (text-layer PDFs + a text receipt)
// through the actual router. Provider from E2E_PROVIDER (claude | ollama | auto,
// default claude). Prints what came back, the time, and an expected-vs-got check
// per key field — a small eval, not a pass/fail gate.
//   docker compose ... run --rm --no-deps -e E2E_PROVIDER=claude -v "$PWD/test:/app/test" procure node test/e2e-llm.mjs
import assert from 'node:assert/strict';
import { extractDocument } from '../src/llm/extract.js';
import { pdfToText } from '../src/llm/ollama.js';

/** Minimal one-page PDF with a real text layer (Helvetica). */
function makePdf(lines) {
  const esc = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const stream = `BT /F1 11 Tf 50 800 Td 14 TL ${lines.map((l) => `(${esc(l)}) Tj T*`).join(' ')} ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const advancePdf = makePdf([
  'Luminus NV - Koning Albert II-laan 7, 1210 Brussel - BTW BE0471.811.661',
  'Bakkerij Janssens BV, Kouter 1, 9000 Gent',
  'Datum: 14/11/2026          Klantnummer: 7001234',
  'Betreft: aanpassing voorschotfacturen elektriciteit',
  'EAN-code: 541448800000000010',
  'Geachte klant,',
  'Op basis van uw verbruik van de afgelopen 12 maanden passen wij uw maandelijks voorschot aan.',
  'Nieuw maandelijks voorschot: EUR 2.450,00 (incl. btw)',
  'Periode: van 01/01/2027 tot en met 31/12/2027, maandelijks te betalen op de 15de.',
  'Eerste vervaldag: 15/01/2027.',
  'Met vriendelijke groeten, Klantendienst Luminus',
  'Dit document vermeldt enkel het voorschot; uw jaarlijkse afrekening volgt apart.',
  'Contact: 078 155 100 - www.luminus.be - IBAN BE12 3456 7890 1234',
  'Uw voorschot wordt automatisch gedomicilieerd van rekening BE68 5390 0754 7034.',
]);

const receipt = `BRICO GENT-ZUID  - Kortrijksesteenweg 1100, 9051 Gent
Kasticket 0042-118833   21/11/2026 10:42
ITEMS
2 x Kabel XVB 3G2.5 per m      25 m   1,35   67,50
1 x Zekering automaat 20A C        14,99   14,99
1 x Kabelgoot wit 2m                9,49    9,49
TOTAAL INCL. BTW                         91,98
BTW 21%                                  15,96
Betaald met Bancontact`;

const contractPdf = makePdf([
  'ENGIE Electrabel NV - Simon Bolivarlaan 36, 1000 Brussel - BTW BE0403.170.701',
  'LEVERINGSOVEREENKOMST ELEKTRICITEIT - PROFESSIONEEL   Ref. EB-2026-55871',
  'Klant: Bakkerij Janssens BV, BE0123.456.789, Kouter 1, 9000 Gent',
  'Leveringspunt EAN 541448800000000010 - geschat jaarverbruik 120 MWh',
  'Looptijd: 01/01/2027 tot en met 31/12/2028 (24 maanden).',
  'Prijs energie: 0,1 x Belpex DAM maandgemiddelde (EUR/MWh) + 1,25 c EUR/kWh',
  'Vaste vergoeding: 15,00 EUR per maand. Groene stroom en WKK: 12,40 EUR/MWh.',
  'Volumetolerantie: +/- 15% op het geschatte jaarverbruik; afwijkingen worden verrekend.',
  'Stilzwijgende verlenging met 12 maanden tenzij opgezegd met een opzegtermijn van 3 maanden.',
  'Leverancier mag de prijsformule aanpassen mits 1 maand voorafgaande kennisgeving.',
  'Betalingstermijn: 15 dagen na factuurdatum. Maandelijkse voorschotten.',
  'Ondertekend te Gent op 20/11/2026.',
]);

const text = await pdfToText(advancePdf);
assert.ok(text.text.includes('2.450,00'), 'PDF text layer extracted');

const provider = process.env.E2E_PROVIDER || 'claude';
const cases = [
  ['electricity contract (PDF)', contractPdf, 'application/pdf', (x) => ({
    docType: [x.docType, 'contract'], supplier: [/engie|electrabel/i.test(x.contract?.supplier || ''), true], start: [x.contract?.startDate, '2027-01-01'], end: [x.contract?.endDate, '2028-12-31'],
    noticeDays: [x.contract?.noticePeriodDays, 90], autoRenewal: [x.contract?.autoRenewal, true], tolerancePct: [x.contract?.volumeTolerancePct, 15],
    unilateral: [x.contract?.unilateralPriceChange, true], volumeMWh: [x.contract?.contractedVolumeMWh, 120],
    indexedBelpex: [(x.contract?.priceComponents || []).some((c) => c.kind === 'indexed' && /belpex/i.test(c.index || '')), true],
  })],
  ['advance letter (PDF)', advancePdf, 'application/pdf', (x) => ({
    docType: [x.docType, 'advance_payment'], amount: [x.advance?.amount, 2450], start: [x.advance?.periodStart, '2027-01-01'], end: [x.advance?.periodEnd, '2027-12-31'], frequency: [x.advance?.frequency, 'monthly'],
  })],
  ['receipt (text)', Buffer.from(receipt), 'text/plain', (x) => ({
    docType: [x.docType, 'receipt'], vendor: [/brico/i.test(x.receipt?.vendor || ''), true], items: [x.receipt?.items?.length, 3], total: [x.receipt?.totalInclVat, 91.98], date: [x.receipt?.purchasedAt, '2026-11-21'],
  })],
];
let right = 0; let total = 0;
for (const [label, buf, mime, check] of cases) {
  const t0 = Date.now();
  try {
    const r = await extractDocument(buf, mime, { fileName: label, customerName: 'Bakkerij Janssens' }, { provider });
    const fields = check(r.extraction);
    const wrong = Object.entries(fields).filter(([, [got, want]]) => got !== want).map(([k, [got, want]]) => `${k}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
    right += Object.keys(fields).length - wrong.length; total += Object.keys(fields).length;
    console.log(JSON.stringify({ label, model: r.model, seconds: Math.round((Date.now() - t0) / 1000), confidence: r.extraction.confidence, correct: `${Object.keys(fields).length - wrong.length}/${Object.keys(fields).length}`, wrong, warnings: r.extraction.warnings }));
  } catch (e) {
    console.log(JSON.stringify({ label, seconds: Math.round((Date.now() - t0) / 1000), failed: e.code, error: e.message.slice(0, 300) }));
  }
}
console.log(JSON.stringify({ provider, fieldsCorrect: `${right}/${total}` }));
process.exit(0);
