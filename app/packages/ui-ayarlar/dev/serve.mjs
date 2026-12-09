// YALNIZ GELİŞTİRME: ekranları react-native-web ile tarayıcıda açar, gerçek Node demo sunucusuna (/api) bağlar.
// Ürüne girmez. Kullanım: node dev/serve.mjs [port]   (demo sunucuyu kendisi başlatır)
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../..');   // depo kökü
const PORT = Number(process.argv[2] || 5179), DEMO = 17878;

const demo = spawn('node', [path.join(root, 'bin/kumru.js'), '--demo', '--no-open', '--port', String(DEMO)], { cwd: root });
process.on('exit', () => demo.kill());
const key = await new Promise((res, rej) => {
  demo.stdout.on('data', (b) => { const m = /#key=(\S+)/.exec(String(b)); if (m) res(m[1]); });
  demo.on('exit', () => rej(new Error('demo sunucu kapandı')));
});
const base = `http://127.0.0.1:${DEMO}`;
const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ key }) });
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];

const out = await build({
  entryPoints: [path.join(here, 'main.tsx')], bundle: true, write: false, format: 'iife', jsx: 'automatic', target: 'es2020',
  alias: { 'react-native': 'react-native-web' }, define: { 'process.env.NODE_ENV': '"development"', __DEV__: 'true' }, loader: { '.ttf': 'dataurl' },
  absWorkingDir: here,
});
const js = out.outputFiles[0].text;
const html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{margin:0;height:100%}#root{display:flex}body{font-family:-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}</style><div id="root"></div><script src="/app.js"></script>';

http.createServer(async (req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(js); }
  if (req.url.startsWith('/api/')) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await fetch(base + req.url, { method: req.method, headers: { 'content-type': 'application/json', origin: base, cookie }, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json' });
    return res.end(Buffer.from(await r.arrayBuffer()));
  }
  res.writeHead(200, { 'content-type': 'text/html' }); res.end(html);
}).listen(PORT, '127.0.0.1', () => console.log(`hazır http://127.0.0.1:${PORT}`));
