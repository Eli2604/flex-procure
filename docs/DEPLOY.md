# Deploy

## 1. GitHub (one-time, manual)

1. On github.com → **New repository** → owner `Eli2604`, name `flex-procure`, **Private**.
   Leave *Add a README*, *.gitignore* and *licence* **unticked** (the repo must be empty).
2. Hand the URL (`https://github.com/Eli2604/flex-procure.git`) to Claude, or run:
   ```bash
   cd ~/repos/flex-procure
   git remote add origin https://github.com/Eli2604/flex-procure.git
   git push -u origin main
   ```
   Git Credential Manager asks you to sign in on the first push.
3. Repository → Settings → Actions → General → *Workflow permissions*: **Read and write**
   (lets CI publish `ghcr.io/eli2604/flex-procure`).
4. Optional: in the EMS repo README, link here — the two stay separate repositories.

## 2. QNAP

From a machine on the NAS network (LAN or VPN). Keep the NAS address, SSH user and
key out of the repo — put them in a gitignored `.deploy.env` at the repo root:

```sh
QNAP_HOST=<user>@<nas-ip>
SSH_KEY=$HOME/.ssh/<your-key>
```

then:

```bash
QNAP_HOST=<user>@<nas-ip> bash scripts/qnap-deploy.sh          # build on the NAS
QNAP_HOST=<user>@<nas-ip> bash scripts/qnap-deploy.sh --pull   # use the ghcr image
```

`qnap-install.sh` then discovers the EMS stack and sets everything up; see its header.
Secrets live in `/share/Container/flex-procure/.env` (mode 600). Re-run to upgrade.

## 3. EMS link by hand (external EMS database)

When the EMS uses a database outside the stack, the install script cannot reach root.
Generate the grants from the pinned contract and run them as an admin there:

```bash
docker run --rm --entrypoint node flex-procure:local -e \
  "import('./src/ems/schema.js').then(m=>console.log(m.grantSql('procure_ro')))" \
  | sed 's/${DB}/ems/g'
```

```sql
CREATE USER 'procure_ro'@'%' IDENTIFIED BY '<password>';
-- paste the GRANT lines printed above
FLUSH PRIVILEGES;
```

Then set `EMS_DB_HOST`, `EMS_DB_PASSWORD` (and `EMS_TENANT_ID` to limit to one
organisation) in `.env` and re-run the install.

## 4. Ollama

Uses the EMS `ollama` container. Text model defaults to `llama3.2` (already pulled by
the EMS). For photos/scans locally, set `PROCURE_OLLAMA_VISION_MODEL` (e.g.
`qwen2.5vl:3b`) and `PROCURE_OLLAMA_PULL_VISION=1`, and raise the EMS
`OLLAMA_MEM_LIMIT` — the default 3 GB is too small for a vision model plus context.

## 5. Chat from the EMS (Open WebUI)

`procure-mcp` serves the tools as an **OpenAPI tool server** and as **MCP**; both sit on
the EMS network, so Open WebUI reaches them by container name.

In Open WebUI: **Admin Panel → Settings → Tools** (labelled *Tool Servers* / *External
Tools* depending on version) → **+**:

| Field | Value |
|---|---|
| URL | `http://flex-procure-procure-mcp-1:3151` |
| OpenAPI spec path | `openapi.json` |
| Auth | Bearer — `PROCURE_API_TOKEN` from `/share/Container/flex-procure/.env` |

Newer Open WebUI versions also accept an MCP (Streamable HTTP) connection: URL
`http://flex-procure-procure-mcp-1:3151/mcp`, same bearer token. The EMS's own MCP
(`mcp-http`, port 3146) can be added the same way, so one chat sees both.

Then in a chat, enable the tool server and pick a model with tool calling (`llama3.2`
supports it; small models call tools less reliably — try "list my contracts with high
risk" first). ⚠ Not yet verified against the Open WebUI version the EMS pins
(v0.11.4-slim): field names in that admin screen may differ.

## 6. Settings that live in the app, not in `.env`

- **Settings → Document sources**: which Nextcloud folders are watched, and whether a
  folder's subfolders are customers or the folder belongs to one customer (and site).
  On first boot one source is created from `NEXTCLOUD_ROOT` (default `/Customers`).
- **Settings → Document categories**: enable/disable built-ins, add your own, pick the
  icon, who is notified, and extra fields to extract per category.

## 7. Getting the admin password (or the tool token) without logging in to the NAS

Copies it from the NAS `.env` straight to the clipboard — never printed, never stored on
this PC (needs `.deploy.env` with `QNAP_HOST`/`SSH_KEY`):

```bash
bash scripts/admin-password.sh                    # PROCURE_ADMIN_PASSWORD
bash scripts/admin-password.sh PROCURE_API_TOKEN  # the MCP / Open WebUI tool token
```

PowerShell: `powershell -ExecutionPolicy Bypass -File scripts/admin-password.ps1`
(if your execution policy blocks unsigned local scripts).

## 8. Opening it by name: https://procure.local

Same experience as the EMS, without touching the EMS edge or its certificate:

1. Find the DHCP network on the NAS: `docker network ls --filter driver=qnet` — the one
   with `dhcp` in its name (Nourish's web container is on it too). In `/share/Container/flex-procure/.env` add
   `COMPOSE_FILE=docker-compose.yml:docker-compose.lan.yml` and `LAN_NETWORK=<that name>`.
   The web container gets its own address from the router and `procure-mdns` announces
   it as `procure.local` (`MDNS_NAME` to change).
2. Issue its own certificate from the step-ca already on the NAS (the root your devices
   already trust for the EMS): `sh scripts/issue-cert.sh <step-ca container> procure.local`.
   Renew every 90 days (same command). The app then serves HTTPS on 443 and redirects 80.
3. `docker compose up -d`.

Without a certificate the app stays plain HTTP on the NAS port (3150). Note: `.local`
names rely on mDNS; a client on a network segment that doesn't pass mDNS (some Wi-Fi
setups) won't resolve it — there, a DNS record on the router for `procure.local` → the
container's address does the same job.
