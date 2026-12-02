// Loads every module (no DB connection is opened at import time) so a typo or a
// wrong SDK import path fails CI before it fails a container on the NAS.
process.env.PROCURE_SESSION_SECRET ||= 'smoke';
const mods = [
  '../src/config.js', '../src/db/models.js', '../src/llm/schemas.js', '../src/llm/extract.js', '../src/llm/ollama.js', '../src/llm/claude.js', '../src/ems/client.js', '../src/ingest/nextcloud.js',
  '../src/ingest/pipeline.js', '../src/services/insights.js', '../src/services/verification.js', '../src/jobs/worker.js',
  '../src/web/app.js', '../src/mcp/server.js', '../src/mcp/tools.js',
];
for (const m of mods) await import(m);
const { buildMcp } = await import('../src/mcp/server.js');
buildMcp();
const { createApp } = await import('../src/web/app.js');
createApp();
const { createToolApp } = await import('../src/mcp/server.js');
createToolApp();
const { openApiSpec, TOOLS } = await import('../src/mcp/tools.js');
const spec = openApiSpec('http://x');
if (Object.keys(spec.paths).length !== TOOLS.length) throw new Error('OpenAPI paths != tools');
const { z } = await import('zod');
const { DocumentExtraction } = await import('../src/llm/schemas.js');
z.toJSONSchema(DocumentExtraction, { target: 'draft-7' });
const { pdfToText } = await import('../src/llm/ollama.js');
if (typeof pdfToText !== 'function') throw new Error('pdfToText missing');
console.log(`ok: ${mods.length} modules import, MCP + app build, schema converts`);
