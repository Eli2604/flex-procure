import { test } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { toReadable, htmlToText, DOCX } from '../src/ingest/convert.js';

/** Build a real minimal .docx: a heading paragraph and a 2-row table. */
async function makeDocx() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  const p = (t) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
  const cell = (t) => `<w:tc>${p(t)}</w:tc>`;
  const row = (...cs) => `<w:tr>${cs.map(cell).join('')}</w:tr>`;
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
${p('Offerte elektriciteit — Alpha Energie')}
${p('Looptijd 01/01/2027 – 31/12/2027 &amp; opzeg 3 maanden')}
<w:tbl>${row('Component', 'Eenheid', 'Prijs')}${row('Energie piek', 'EUR/MWh', '96,40')}${row('Vaste vergoeding', 'EUR/maand', '15,00')}</w:tbl>
</w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

test('docx becomes text with table rows kept as rows', async () => {
  const out = await toReadable(await makeDocx(), DOCX, 'offer.docx');
  assert.equal(out.mime, 'text/plain');
  assert.equal(out.converted, 'docx');
  const text = out.buf.toString('utf8');
  assert.match(text, /Offerte elektriciteit — Alpha Energie/);
  assert.match(text, /& opzeg 3 maanden/);
  assert.match(text, /^Energie piek \| EUR\/MWh \| 96,40$/m, 'table row keeps its cells together');
  assert.match(text, /^Vaste vergoeding \| EUR\/maand \| 15,00$/m);
});

test('docx detected by extension even when the MIME type is generic', async () => {
  const out = await toReadable(await makeDocx(), 'application/octet-stream', 'Offer.DOCX');
  assert.equal(out.mime, 'text/plain');
});

test('old .doc is refused with an actionable message; other formats pass through', async () => {
  await assert.rejects(toReadable(Buffer.from('x'), 'application/msword', 'old.doc'), (e) => e.code === 'unsupported_format' && /\.docx or PDF/.test(e.message));
  const pdf = Buffer.from('%PDF-1.4');
  assert.equal((await toReadable(pdf, 'application/pdf', 'a.pdf')).buf, pdf);
});

test('htmlToText keeps lists and decodes entities', () => {
  assert.equal(htmlToText('<ul><li>A &amp; B</li><li>C</li></ul><p>x&nbsp;y</p>'), '• A & B\n• C\nx y');
  assert.equal(htmlToText('<table><tr><td><p>Energie</p><p>piek</p></td><td><p>96,40</p></td></tr></table>'), 'Energie piek | 96,40');
});
