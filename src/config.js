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

  anthropicApiKey: env('ANTHROPIC_API_KEY'),
  claudeModel: env('CONTRACTS_CLAUDE_MODEL', 'claude-opus-5-5'),
  claudeEffort: env('CONTRACTS_CLAUDE_EFFORT', 'medium'),

  nextcloud: {
    url: env('NEXTCLOUD_URL', 'http://ems-nextcloud'),
    user: env('NEXTCLOUD_USER', 'contracts-bot'),
    password: env('NEXTCLOUD_APP_PASSWORD'),
    root: env('NEXTCLOUD_ROOT', '/Customers'),
    pollSeconds: int('NEXTCLOUD_POLL_SECONDS', '120'),
  },

  ems: {
    url: env('EMS_API_URL', 'http://api:3141'),
    webUrl: env('EMS_WEB_URL', 'http://web:3000'),
    token: env('EMS_SERVICE_TOKEN'),
    webhookSecret: env('EMS_WEBHOOK_SECRET'),
  },

  smtp: {
    host: env('SMTP_HOST'),
    port: int('SMTP_PORT', '587'),
    user: env('SMTP_USER'),
    password: env('SMTP_PASSWORD'),
    from: env('SMTP_FROM', 'EMS Contracts <no-reply@localhost>'),
  },
});
