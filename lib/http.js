import { timingSafeEqual } from 'node:crypto';

export function igual(a, b) {
  if (!a || !b) return false;
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export async function lerCorpo(req) {
  if (req.body !== undefined && req.body !== null) {
    return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const txt = Buffer.concat(chunks).toString('utf8');
  return txt ? JSON.parse(txt) : {};
}

export function ehAgente(req) {
  const h = req.headers['authorization'] || '';
  return igual(h.replace(/^Bearer\s+/i, ''), process.env.AGENT_TOKEN);
}
export function ehAdmin(req) {
  return igual(req.headers['x-senha'], process.env.ADMIN_PASSWORD);
}
export function podeVer(req) {
  return ehAdmin(req) || igual(req.headers['x-chave'], process.env.VIEW_KEY);
}

// Embrulha o handler: erros viram JSON 500 com a mensagem
export function rota(fn) {
  return async (req, res) => {
    try { await fn(req, res); }
    catch (e) { console.error(e); json(res, 500, { erro: e.message || String(e) }); }
  };
}
