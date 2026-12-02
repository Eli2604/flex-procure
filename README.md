# ems-contracts

Contract & procurement intelligence for the FleX EMS: drop documents into a customer's
Nextcloud folder and they are classified, extracted, registered, risk-scored, checked
against EMS measurements and the market, and routed to the right people — with offer
comparison, budget tracking, invoice verification, renewal monitoring, supplier
scorecards and procurement advice, all also available over MCP.

- Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Features & stories: [docs/PLAN.md](docs/PLAN.md)
- EMS side: branch `feat/contracts-bridge` in the EMS repo (`/api/contracts-bridge/v1`)

## Run

```bash
npm install
npm test                 # domain unit tests
npm run check            # every module imports, MCP + app build

# full stack locally (no EMS needed)
cp .env.example .env.local   # fill the change-me values
docker compose -f docker-compose.yml -f docker-compose.local.yml --env-file .env.local -p ems-contracts-local up -d --build
# end-to-end pipeline against the real DB (canned extractions, no API key needed)
docker compose -f docker-compose.yml -f docker-compose.local.yml --env-file .env.local -p ems-contracts-local \
  run --rm --no-deps -v "$PWD/test:/app/test" contracts node test/e2e-pipeline.mjs
```

## Deploy to the QNAP

```bash
QNAP_HOST=admin@<nas-ip> bash scripts/qnap-deploy.sh
```

Ships the committed tree, then `scripts/qnap-install.sh` on the NAS discovers the EMS
stack and defines the setup: secrets, Nextcloud user + app password + `/Customers`
shared with group `contracts`, an EMS service token, image build, `docker compose up`,
edge route, health check. Re-run to upgrade; existing `.env` values are kept.

## MCP

```json
{ "mcpServers": { "ems-contracts": {
    "type": "http", "url": "http://<nas>:3151/mcp",
    "headers": { "Authorization": "Bearer <CONTRACTS_API_TOKEN>" } } } }
```
