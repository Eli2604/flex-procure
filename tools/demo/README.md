# Demo stack and showcase video

A separate stack with **dummy data only**, for screenshots and the LinkedIn video
([docs/linkedin-project-showcase.md](../../docs/linkedin-project-showcase.md)).

| File | What it is |
|---|---|
| `data.mjs` | The made-up world: two customers, three sites, EANs in a dummy range, monthly consumption, market forwards. |
| `demo-ems.mjs` | A stand-in EMS: the same MCP tools FleX Procure calls on the real one (`test/fakeEmsMcp.mjs`), answering from `data.mjs`. |
| `seed.mjs` | Feeds 22 documents through the **real pipeline** with canned extractions, plus 2026 budgets. Refuses to run outside the demo stack. |
| `docker-compose.demo.yml` + `up.sh` | Own project (`flex-procure-demo`), database, data folder and ports (3160/3161). |
| `ems-demo.sh` + `ems-demo.sql` | The EMS half: a local checkout of the EMS on a throwaway database with the EMS's own fixture organisations (fictional), tidied for the video. Sign-in `ci@ems.test` (Brouwerij De Kade). |
| `ems-live-feed.mjs` | A pretend site hub for the brewhouse: pushes dummy live readings every 10 s and answers as its Home Assistant API, so the site shows online with live values. |
| `scenes.cjs` | The animated scenes: a file dropping into the customer's folder, and the architecture. |
| `record.cjs` | Drives both apps in Edge, records captions + cursor + cards, encodes MP4 with ffmpeg in Docker. |

```sh
bash tools/demo/up.sh            # build, start, seed → http://localhost:3160 (demo@flexprocure.example / demo-showcase)
bash tools/demo/up.sh down       # remove it again (database and data folder included)

# the EMS part: the EMS on its own demo database (first run seeds for a few minutes)
EMS_SRC=<EMS checkout> bash tools/demo/ems-demo.sh       # → http://127.0.0.1:3170 (ci@ems.test / demo-showcase)
node tools/demo/ems-live-feed.mjs &                      # live readings for the brewhouse (keep it running)
bash tools/demo/ems-demo.sh down

PLAYWRIGHT=<folder>/node_modules/playwright node tools/demo/record.cjs <out-folder> http://127.0.0.1:3170
```

The video **accepts an offer** (that is the point of one scene), so re-seed before recording
again: `up.sh down && up.sh`. Needs Microsoft Edge and Docker; no ffmpeg on the host.
The EMS demo keeps its state in `tools/demo/.data-ems` (not under `.data`, which `up.sh down`
wipes). Use `127.0.0.1` for the EMS and `localhost` for FleX Procure: cookies ignore the port, so
the two sessions would otherwise overwrite each other. Map tiles are fetched from
OpenStreetMap during the recording (CARTO watermarks tiles without a key). The agent runs on
a local Ollama model; on a laptop CPU the first answer takes minutes, and the recorder cuts
that wait from the video.
