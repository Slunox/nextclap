// Petit serveur local pour essayer l'appli : node scripts/serve.mjs, puis http://localhost:8080
// Avec --demo[=6000] : des milliers de sorties factices à la place des vraies, pour éprouver le défilement
// (rien n'est écrit, data/releases.json n'est pas touché).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +process.env.PORT || 8080;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const RELEASES = 'data/releases.json';
let demo = null;
const arg = process.argv.find(a => a === '--demo' || a.startsWith('--demo='));
if (arg) {
  const { demoData } = await import('./demo-data.mjs');
  const data = await demoData(+arg.split('=')[1] || 6000);
  demo = Buffer.from(JSON.stringify(data));
  console.log(`Démo : ${data.items.length} sorties factices, du ${data.from} au ${data.to} (${Math.round(demo.length / 1024)} Ko), servies à la place de ${RELEASES}.`);
}

createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
  if (path.startsWith('..') || /(^|[/\\])\./.test(path)) { res.writeHead(403).end(); return; }
  if (demo && path.replace(/\\/g, '/') === RELEASES) {
    res.writeHead(200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' }).end(demo);
    return;
  }
  const file = join(ROOT, path || 'index.html');
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(body);
  } catch {
    res.writeHead(404).end('Introuvable');
  }
}).listen(PORT, () => console.log(`http://localhost:${PORT}`));
