import { q } from '../../lib/db.js';
import { json, lerCorpo, rota } from '../../lib/http.js';
import { confereSenha, criarSessao, encerrarSessao, usuarioDe } from '../../lib/auth.js';

// POST {usuario, senha} entra · DELETE sai · GET diz quem está logado
export default rota(async (req, res) => {
  if (req.method === 'GET') {
    const u = await usuarioDe(req);
    return u ? json(res, 200, u) : json(res, 401, { erro: 'não logado' });
  }
  if (req.method === 'DELETE') { await encerrarSessao(req); return json(res, 200, { ok: true }); }
  if (req.method !== 'POST') return json(res, 405, { erro: 'método não suportado' });
  const b = await lerCorpo(req);
  const [u] = await q('SELECT id, nome, perfil, senha_hash FROM usuarios WHERE LOWER(nome) = LOWER($1)', [String(b.usuario || '').trim()]);
  if (!u || !confereSenha(b.senha || '', u.senha_hash)) {
    await new Promise(r => setTimeout(r, 700)); // atrasa tentativa errada
    return json(res, 401, { erro: 'Usuário ou senha incorretos' });
  }
  json(res, 200, { token: await criarSessao(u.id), nome: u.nome, perfil: u.perfil });
});
