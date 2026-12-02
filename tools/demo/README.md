# Demo stack and showcase video

A separate stack with **dummy data only**, for screenshots and the LinkedIn video
([docs/linkedin-project-showcase.md](../../docs/linkedin-project-showcase.md)).

| File | What it is |
|---|---|
| `data.mjs` | The made-up world: two customers, three sites, EANs in a dummy range, monthly consumption, market forwards. |
| `demo-ems.mjs` | A stand-in EMS: the same MCP tools FleX Procure calls on the real one (`test/fakeEmsMcp.mjs`), answering from `data.mjs`. |
| `seed.mjs` | Feeds 22 documents through the **real pipeline** with canned extractions, plus 2026 budgets. Refuses to run outside the demo stack. |
| `docker-compose.demo.yml` + `up.sh` | Own project (`flex-procure-demo`), database, data folder and ports (3160/3161). |
| `record.cjs` | Drives the app in Edge, records captions + cursor + cards, encodes MP4 with ffmpeg in Docker. |

```sh
bash tools/demo/up.sh            # build, start, seed → http://localhost:3160 (demo@flexprocure.example / demo-showcase)
bash tools/demo/up.sh down       # remove it again (database and data folder included)

# optional EMS glance: the EMS image's public pages (no database, no customer data)
docker run -d --rm --name ems-glance -p 127.0.0.1:3199:3000 -e DB_HOST=127.0.0.1 -e EMS_MODE=cloud ghcr.io/eli2604/ems-web:latest

PLAYWRIGHT=<folder>/node_modules/playwright node tools/demo/record.cjs <out-folder> http://127.0.0.1:3199
```

The video **accepts an offer** (that is the point of one scene), so re-seed before recording
again: `up.sh down && up.sh`. Needs Microsoft Edge and Docker; no ffmpeg on the host.
