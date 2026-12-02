# Deploy

## 1. GitHub (one-time, manual)

1. On github.com → **New repository** → owner `Eli2604`, name `ems-contracts`, **Private**.
   Leave *Add a README*, *.gitignore* and *licence* **unticked** (the repo must be empty).
2. Hand the URL (`https://github.com/Eli2604/ems-contracts.git`) to Claude, or run:
   ```bash
   cd ~/repos/ems-contracts
   git remote add origin https://github.com/Eli2604/ems-contracts.git
   git push -u origin main
   ```
   Git Credential Manager asks you to sign in on the first push.
3. Repository → Settings → Actions → General → *Workflow permissions*: **Read and write**
   (lets CI publish `ghcr.io/eli2604/ems-contracts`).
4. Optional: in the EMS repo README, link here — the two stay separate repositories.

## 2. QNAP

From a machine on the NAS network (LAN or VPN):

```bash
QNAP_HOST=<user>@<nas-ip> bash scripts/qnap-deploy.sh          # build on the NAS
QNAP_HOST=<user>@<nas-ip> bash scripts/qnap-deploy.sh --pull   # use the ghcr image
```

`qnap-install.sh` then discovers the EMS stack and sets everything up; see its header.
Secrets live in `/share/Container/ems-contracts/.env` (mode 600). Re-run to upgrade.

## 3. EMS link by hand (external EMS database)

When the EMS uses a database outside the stack, the install script cannot reach root.
Generate the grants from the pinned contract and run them as an admin there:

```bash
docker run --rm --entrypoint node ems-contracts:local -e \
  "import('./src/ems/schema.js').then(m=>console.log(m.grantSql('contracts_ro')))" \
  | sed 's/${DB}/ems/g'
```

```sql
CREATE USER 'contracts_ro'@'%' IDENTIFIED BY '<password>';
-- paste the GRANT lines printed above
FLUSH PRIVILEGES;
```

Then set `EMS_DB_HOST`, `EMS_DB_PASSWORD` (and `EMS_TENANT_ID` to limit to one
organisation) in `.env` and re-run the install.

## 4. Ollama

Uses the EMS `ollama` container. Text model defaults to `llama3.2` (already pulled by
the EMS). For photos/scans locally, set `CONTRACTS_OLLAMA_VISION_MODEL` (e.g.
`qwen2.5vl:3b`) and `CONTRACTS_OLLAMA_PULL_VISION=1`, and raise the EMS
`OLLAMA_MEM_LIMIT` — the default 3 GB is too small for a vision model plus context.
