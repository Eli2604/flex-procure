// Single place that reads process.env (same rule as the EMS repo: no env reads
// outside the config loader). Values with `change-me` are treated as absent.

const env = (k, d) => {
  const v = process.env[k];
  return v == null || v === '' || v === 'change-me' ? d : v;
};
const int = (k, d) => Number.parseInt(env(k, d), 10);

export const config = Object.freeze({
  role: env('PROCURE_ROLE', 'web'), // web | worker | mcp | all
  port: int('PROCURE_PORT', '3150'),
  mcpPort: int('PROCURE_MCP_PORT', '3151'),
  publicUrl: env('PROCURE_PUBLIC_URL', 'http://localhost:3150'),
  basePath: env('PROCURE_BASE_PATH', ''), // e.g. /procure behind a path-based proxy
  dataDir: env('PROCURE_DATA_DIR', './data'),
  sessionSecret: env('PROCURE_SESSION_SECRET'),
  apiToken: env('PROCURE_API_TOKEN'), // bearer for API + MCP (service-to-service)

  db: {
    host: env('PROCURE_DB_HOST', 'procure-db'),
    port: int('PROCURE_DB_PORT', '3306'),
    name: env('PROCURE_DB_NAME', 'procure'),
    user: env('PROCURE_DB_USER', 'procure'),
    password: env('PROCURE_DB_PASSWORD'),
    dialect: env('PROCURE_DB_DIALECT', 'mariadb'),
  },

  llm: {
    provider: env('PROCURE_LLM_PROVIDER', 'auto'), // auto | ollama | claude
    escalateConfidence: Number(env('PROCURE_ESCALATE_CONFIDENCE', '0.75')),
    escalateTypes: env('PROCURE_ESCALATE_TYPES', 'contract,offer,invoice').split(',').map((s) => s.trim()).filter(Boolean),
  },
  anthropicApiKey: env('ANTHROPIC_API_KEY'),
  claudeModel: env('PROCURE_CLAUDE_MODEL', 'claude-opus-5-5'),
  claudeEffort: env('PROCURE_CLAUDE_EFFORT', 'medium'),
  ollama: {
    // The EMS stack's container (`container_name: ollama`) over the EMS network.
    url: env('OLLAMA_URL', 'http://ollama:11434'),
    // Default to the model EMS already pulls, so the local path costs no download.
    textModel: env('PROCURE_OLLAMA_TEXT_MODEL', 'llama3.2'),
    // Images (nameplates, installation photos, receipts). Empty = images go to Claude.
    visionModel: env('PROCURE_OLLAMA_VISION_MODEL', ''),
    numCtx: int('PROCURE_OLLAMA_NUM_CTX', '16384'),
    timeoutMs: int('PROCURE_OLLAMA_TIMEOUT_MS', '300000'),
  },

  nextcloud: {
    url: env('NEXTCLOUD_URL', 'http://ems-nextcloud'),
    user: env('NEXTCLOUD_USER', 'procure-bot'),
    password: env('NEXTCLOUD_APP_PASSWORD'),
    root: env('NEXTCLOUD_ROOT', '/Customers'),
    pollSeconds: int('NEXTCLOUD_POLL_SECONDS', '120'),
  },

  // EMS link: the EMS MCP (preferred) or, legacy, a read-only database user (SELECT on the tables in
  // src/ems/schema.js, INSERT on Notifications). No EMS code change is needed.
  ems: {
    // mcp (preferred: the EMS's own MCP, token-scoped) | db (read-only DB user, legacy) | off
    mode: env('EMS_MODE', env('EMS_MCP_TOKEN') ? 'mcp' : 'db'),
    mcp: {
      url: env('EMS_MCP_URL', 'http://ems-mcp-http-1:3146/mcp'),
      token: env('EMS_MCP_TOKEN'), // ems_v1_ token of ONE EMS organisation
    },
    db: {
      host: env('EMS_DB_HOST', 'db'),
      port: int('EMS_DB_PORT', '3306'),
      name: env('EMS_DB_NAME', 'ems'),
      user: env('EMS_DB_USER', 'procure_ro'),
      password: env('EMS_DB_PASSWORD'),
    },
    // Limit to one EMS organisation; empty = every organisation (operator install).
    tenantId: env('EMS_TENANT_ID') ? Number(env('EMS_TENANT_ID')) : null,
    webUrl: env('EMS_WEB_URL', ''),
    biddingZone: env('EMS_BIDDING_ZONE', 'BE'),
  },

  smtp: {
    host: env('SMTP_HOST'),
    port: int('SMTP_PORT', '587'),
    user: env('SMTP_USER'),
    password: env('SMTP_PASSWORD'),
    from: env('SMTP_FROM', 'FleX Procure <no-reply@localhost>'),
  },
});
