import { q } from '../../lib/db.js';
import { json, lerCorpo, rota } from '../../lib/http.js';
import { adminDe, hashSenha } from '../../lib/auth.js';

const PERFIS = ['admin', 'painel'];
const admins = async () => (await q(`SELECT COUNT(*)::int AS n FROM usuarios WHERE perfil = 'admin'`))[0].n;

// GET lista · POST {nome, senha, perfil} cria · PATCH ?id= {senha} e/ou {perfil} · DELETE ?id= remove
export default rota(async (req, res) => {
  const eu = await adminDe(req);
  if (!eu) return json(res, 401, { erro: 'faça login' });
  const id = Number(new URL(req.url, 'http://x').searchParams.get('id')) || null;

  if (req.method === 'GET') return json(res, 200, await q('SELECT id, nome, perfil, criado_em FROM usuarios ORDER BY LOWER(nome)'));

  if (req.method === 'POST') {
    const b = await lerCorpo(req);
    const nome = String(b.nome || '').trim();
    if (!nome) return json(res, 400, { erro: 'informe o nome' });
    if (String(b.senha || '').length < 6) return json(res, 400, { erro: 'a senha precisa ter pelo menos 6 caracteres' });
    const perfil = PERFIS.includes(b.perfil) ? b.perfil : 'admin';
    try { await q('INSERT INTO usuarios (nome, senha_hash, perfil) VALUES ($1, $2, $3)', [nome, hashSenha(b.senha), perfil]); }
    catch (e) { if (/unique|duplicate/i.test(e.message)) return json(res, 409, { erro: 'já existe usuário com esse nome' }); throw e; }
    return json(res, 201, { ok: true });
  }

  if (req.method === 'PATCH') {
    const b = await lerCorpo(req);
    if (!id) return json(res, 400, { erro: 'falta ?id=' });
    if (b.perfil !== undefined) {
      if (!PERFIS.includes(b.perfil)) return json(res, 400, { erro: 'perfil inválido' });
      if (id === eu.id && b.perfil !== 'admin') return json(res, 400, { erro: 'você não pode tirar o próprio acesso de admin' });
      const r = await q('UPDATE usuarios SET perfil = $2 WHERE id = $1 RETURNING id', [id, b.perfil]);
      if (!r.length) return json(res, 404, { erro: 'usuário não encontrado' });
      if (b.senha === undefined) return json(res, 200, { ok: true });
    }
    if (String(b.senha || '').length < 6) return json(res, 400, { erro: 'a senha precisa ter pelo menos 6 caracteres' });
    const r = await q('UPDATE usuarios SET senha_hash = $2 WHERE id = $1 RETURNING id', [id, hashSenha(b.senha)]);
    if (!r.length) return json(res, 404, { erro: 'usuário não encontrado' });
    if (id !== eu.id) await q('DELETE FROM sessoes WHERE usuario_id = $1', [id]); // derruba sessões dele
    return json(res, 200, { ok: true });
  }

  if (req.method === 'DELETE') {
    if (!id) return json(res, 400, { erro: 'falta ?id=' });
    if (id === eu.id) return json(res, 400, { erro: 'você não pode remover o próprio usuário' });
    const [alvo] = await q('SELECT perfil FROM usuarios WHERE id = $1', [id]);
    if (alvo?.perfil === 'admin' && (await admins()) <= 1) return json(res, 400, { erro: 'precisa sobrar pelo menos um admin' });
    await q('DELETE FROM usuarios WHERE id = $1', [id]);
    return json(res, 200, { ok: true });
  }
  json(res, 405, { erro: 'método não suportado' });
});
