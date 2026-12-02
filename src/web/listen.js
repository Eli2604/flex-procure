// Where the web role listens. Always plain HTTP on PROCURE_PORT (the NAS port and the
// EMS network use it). When a certificate is present in <data>/tls — fullchain.pem
// (leaf + intermediate) and key.pem, issued by scripts/issue-cert.sh — also HTTPS on
// PROCURE_HTTPS_PORT. With PROCURE_STANDARD_PORTS=1 (the LAN-address overlay,
// docker-compose.lan.yml) HTTPS is on 443 and 80 redirects to it, so the app opens as
// https://procure.local with no port, like the EMS.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { config } from '../config.js';

export function listenAll(app) {
  http.createServer(app).listen(config.port, () => console.log(`[web] http on :${config.port}${config.basePath}`));

  const dir = process.env.PROCURE_TLS_DIR || path.join(config.dataDir, 'tls');
  const cert = path.join(dir, 'fullchain.pem'), key = path.join(dir, 'key.pem');
  if (!fs.existsSync(cert) || !fs.existsSync(key)) return;
  const standard = process.env.PROCURE_STANDARD_PORTS === '1';
  const httpsPort = standard ? 443 : Number(process.env.PROCURE_HTTPS_PORT || 3443);
  https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, app)
    .listen(httpsPort, () => console.log(`[web] https on :${httpsPort}`));
  if (standard) {
    http.createServer((req, res) => {
      const host = String(req.headers.host || '').replace(/:\d+$/, '');
      res.writeHead(301, { Location: `https://${host}${req.url}` }).end();
    }).listen(80, () => console.log('[web] :80 redirects to https'));
  }
}
