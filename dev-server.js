// Servidor local só para testes (na Vercel não é usado).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
process.env.DB_LOCAL ??= '1';
const rotas = {
  '/api/agent/config': './api/agent/config.js',
  '/api/agent/report': './api/agent/report.js',
  '/api/state': './api/state.js',
  '/api/admin/printers': './api/admin/printers.js',
  '/api/admin/telegram': './api/admin/telegram.js',
  '/api/admin/login': './api/admin/login.js',
  '/api/admin/usuarios': './api/admin/usuarios.js',
  '/api/admin/ajustes': './api/admin/ajustes.js',
  '/api/admin/estoque': './api/admin/estoque.js',
  '/api/ficha': './api/ficha.js',
  '/api/admin/relatorio': './api/admin/relatorio.js',
  '/api/app': './api/app.js',
};
const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.mjs': 'text/javascript' };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (rotas[u.pathname]) return (await import(rotas[u.pathname])).default(req, res);
  let f = u.pathname === '/' ? '/index.html' : /^\/(admin|estoque|ficha|relatorio|app)$/.test(u.pathname) ? u.pathname + '.html' : u.pathname;
  try { const b = await readFile(path.join('public', f)); res.setHeader('Content-Type', tipos[path.extname(f)] || 'application/octet-stream'); res.end(b); }
  catch { res.statusCode = 404; res.end('404'); }
}).listen(process.env.PORT || 3000, () => console.log('dev em http://localhost:' + (process.env.PORT || 3000)));
