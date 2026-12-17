import { q } from '../lib/db.js';
import { json, lerCorpo, rota } from '../lib/http.js';
import { usuarioDe } from '../lib/auth.js';
import { configApp, pushLigado } from '../lib/push.js';

// App Android: GET → configuração do Firebase (pública) · POST {acao:'registrar'|'remover', token} com x-sessao
export default rota(async (req, res) => {
  if (req.method === 'GET') return json(res, 200, { push: pushLigado() ? configApp() : null });
  if (req.method !== 'POST') return json(res, 405, { erro: 'método não suportado' });
  const eu = await usuarioDe(req);
  if (!eu) return json(res, 401, { erro: 'faça login' });
  const b = await lerCorpo(req);
  const token = String(b.token || '').trim();
  if (!token || token.length > 4096) return json(res, 400, { erro: 'token inválido' });
  if (b.acao === 'remover') { await q('DELETE FROM dispositivos WHERE token = $1', [token]); return json(res, 200, { ok: true }); }
  await q(`INSERT INTO dispositivos (token, usuario_id, visto_em) VALUES ($1, $2, NOW())
           ON CONFLICT (token) DO UPDATE SET usuario_id = $2, visto_em = NOW()`, [token, eu.id || null]);
  json(res, 200, { ok: true });
});
