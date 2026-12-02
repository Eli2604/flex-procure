// Loads every module (no DB connection is opened at import time) so a typo or a
// wrong SDK import path fails CI before it fails a container on the NAS.
process.env.CONTRACTS_SESSION_SECRET ||= 'smoke';
const mods = [
  '../src/config.js', '../src/db/models.js', '../src/llm/schemas.js', '../src/llm/extract.js', '../src/llm/ollama.js', '../src/llm/claude.js', '../src/ems/client.js', '../src/ingest/nextcloud.js',
  '../src/ingest/pipeline.js', '../src/services/insights.js', '../src/services/verification.js', '../src/jobs/worker.js',
  '../src/web/app.js', '../src/mcp/server.js',
];
for (const m of mods) await import(m);
const { buildMcp } = await import('../src/mcp/server.js');
buildMcp();
const { createApp } = await import('../src/web/app.js');
createApp();
const { z } = await import('zod');
const { DocumentExtraction } = await import('../src/llm/schemas.js');
z.toJSONSchema(DocumentExtraction, { target: 'draft-7' });
const { pdfToText } = await import('../src/llm/ollama.js');
if (typeof pdfToText !== 'function') throw new Error('pdfToText missing');
console.log(`ok: ${mods.length} modules import, MCP + app build, schema converts`);
