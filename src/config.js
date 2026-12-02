// Single place that reads process.env (same rule as the EMS repo: no env reads
// outside the config loader). Values with `change-me` are treated as absent.

const env = (k, d) => {
  const v = process.env[k];
  return v == null || v === '' || v === 'change-me' ? d : v;
};
const int = (k, d) => Number.parseInt(env(k, d), 10);

export const config = Object.freeze({
  role: env('CONTRACTS_ROLE', 'web'), // web | worker | mcp | all
  port: int('CONTRACTS_PORT', '3150'),
  mcpPort: int('CONTRACTS_MCP_PORT', '3151'),
  publicUrl: env('CONTRACTS_PUBLIC_URL', 'http://localhost:3150'),
  basePath: env('CONTRACTS_BASE_PATH', ''), // e.g. /contracts behind the EMS edge
  dataDir: env('CONTRACTS_DATA_DIR', './data'),
  sessionSecret: env('CONTRACTS_SESSION_SECRET'),
  apiToken: env('CONTRACTS_API_TOKEN'), // bearer for API + MCP (service-to-service)

  db: {
    host: env('CONTRACTS_DB_HOST', 'contracts-db'),
    port: int('CONTRACTS_DB_PORT', '3306'),
    name: env('CONTRACTS_DB_NAME', 'contracts'),
    user: env('CONTRACTS_DB_USER', 'contracts'),
    password: env('CONTRACTS_DB_PASSWORD'),
    dialect: env('CONTRACTS_DB_DIALECT', 'mariadb'),
  },

  llm: {
    provider: env('CONTRACTS_LLM_PROVIDER', 'auto'), // auto | ollama | claude
    escalateConfidence: Number(env('CONTRACTS_ESCALATE_CONFIDENCE', '0.75')),
    escalateTypes: env('CONTRACTS_ESCALATE_TYPES', 'contract,offer,invoice').split(',').map((s) => s.trim()).filter(Boolean),
  },
  anthropicApiKey: env('ANTHROPIC_API_KEY'),
  claudeModel: env('CONTRACTS_CLAUDE_MODEL', 'claude-opus-5-5'),
  claudeEffort: env('CONTRACTS_CLAUDE_EFFORT', 'medium'),
  ollama: {
    // The EMS stack's container (`container_name: ollama`) over the EMS network.
    url: env('OLLAMA_URL', 'http://ollama:11434'),
    // Default to the model EMS already pulls, so the local path costs no download.
    textModel: env('CONTRACTS_OLLAMA_TEXT_MODEL', 'llama3.2'),
    // Images (nameplates, installation photos, receipts). Empty = images go to Claude.
    visionModel: env('CONTRACTS_OLLAMA_VISION_MODEL', ''),
    numCtx: int('CONTRACTS_OLLAMA_NUM_CTX', '16384'),
    timeoutMs: int('CONTRACTS_OLLAMA_TIMEOUT_MS', '300000'),
  },

  nextcloud: {
    url: env('NEXTCLOUD_URL', 'http://ems-nextcloud'),
    user: env('NEXTCLOUD_USER', 'contracts-bot'),
    password: env('NEXTCLOUD_APP_PASSWORD'),
    root: env('NEXTCLOUD_ROOT', '/Customers'),
    pollSeconds: int('NEXTCLOUD_POLL_SECONDS', '120'),
  },

  // EMS link: read-only database user on the EMS MariaDB (SELECT on the tables in
  // src/ems/schema.js, INSERT on Notifications). No EMS code change is needed.
  ems: {
    mode: env('EMS_MODE', 'db'), // db | off
    db: {
      host: env('EMS_DB_HOST', 'db'),
      port: int('EMS_DB_PORT', '3306'),
      name: env('EMS_DB_NAME', 'ems'),
      user: env('EMS_DB_USER', 'contracts_ro'),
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
    from: env('SMTP_FROM', 'EMS Contracts <no-reply@localhost>'),
  },
});
