// Tool server for chat assistants, two protocols over one tool list (tools.js):
//   POST /mcp              MCP Streamable HTTP (stateless) — Claude, MCP clients
//   GET  /openapi.json     OpenAPI tool server — Open WebUI (the EMS chat on Ollama)
//   POST /tools/<name>
// Bearer token = PROCURE_API_TOKEN for both. It runs beside the EMS MCP rather
// than inside it because the EMS MCP cannot proxy another server; a chat
// client connects to both.

import express from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { TOOLS, openApiSpec } from './tools.js';
import { config } from '../config.js';

const asJson = (data) => JSON.parse(JSON.stringify(data ?? null)); // Sequelize rows → plain

export function buildMcp() {
  const s = new McpServer({ name: 'flex-procure', version: '0.1.0' });
  for (const t of TOOLS) {
    s.registerTool(t.name, { description: t.description, inputSchema: t.input },
      async (args) => ({ content: [{ type: 'text', text: JSON.stringify(asJson(await t.run(args || {})), null, 2) }] }));
  }
  return s;
}

export function authed(req) {
  const h = req.headers.authorization || '';
  if (!config.apiToken || !h.startsWith('Bearer ')) return false;
  const a = Buffer.from(h.slice(7)); const b = Buffer.from(config.apiToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createToolApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.get('/health', (_req, res) => res.json({ ok: true, tools: TOOLS.length }));

  // ── MCP ──
  app.post('/mcp', async (req, res) => {
    if (!authed(req)) return res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'unauthorized' }, id: null });
    const server = buildMcp();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all('/mcp', (_req, res) => res.status(405).set('Allow', 'POST').end());

  // ── OpenAPI tool server ── (the spec itself is public so a client can discover it; every call needs the token)
  app.get('/openapi.json', (req, res) => res.json(openApiSpec(`${req.protocol}://${req.get('host')}`)));
  for (const t of TOOLS) {
    const schema = z.object(t.input);
    app.post(`/tools/${t.name}`, async (req, res) => {
      if (!authed(req)) return res.status(401).json({ error: 'unauthorized' });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
      try { res.json(asJson(await t.run(parsed.data))); } catch (e) { res.status(500).json({ error: e.message }); }
    });
  }
  return app;
}

export function startMcp() {
  createToolApp().listen(config.mcpPort, () => console.log(`[tools] MCP on :${config.mcpPort}/mcp, OpenAPI on :${config.mcpPort}/openapi.json`));
}
