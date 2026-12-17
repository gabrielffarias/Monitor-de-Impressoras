import { q } from '../../lib/db.js';
import { json, lerCorpo, rota } from '../../lib/http.js';
import { usuarioDe, hashSenha } from '../../lib/auth.js';

// GET lista · POST {nome, senha} cria · PATCH ?id= {senha} troca senha · DELETE ?id= remove
export default rota(async (req, res) => {
  const eu = await usuarioDe(req);
  if (!eu) return json(res, 401, { erro: 'faça login' });
  const id = Number(new URL(req.url, 'http://x').searchParams.get('id')) || null;

  if (req.method === 'GET') return json(res, 200, await q('SELECT id, nome, criado_em FROM usuarios ORDER BY LOWER(nome)'));

  if (req.method === 'POST') {
    const b = await lerCorpo(req);
    const nome = String(b.nome || '').trim();
    if (!nome) return json(res, 400, { erro: 'informe o nome' });
    if (String(b.senha || '').length < 6) return json(res, 400, { erro: 'a senha precisa ter pelo menos 6 caracteres' });
    try { await q('INSERT INTO usuarios (nome, senha_hash) VALUES ($1, $2)', [nome, hashSenha(b.senha)]); }
    catch (e) { if (/unique|duplicate/i.test(e.message)) return json(res, 409, { erro: 'já existe usuário com esse nome' }); throw e; }
    return json(res, 201, { ok: true });
  }

  if (req.method === 'PATCH') {
    const b = await lerCorpo(req);
    if (!id) return json(res, 400, { erro: 'falta ?id=' });
    if (String(b.senha || '').length < 6) return json(res, 400, { erro: 'a senha precisa ter pelo menos 6 caracteres' });
    const r = await q('UPDATE usuarios SET senha_hash = $2 WHERE id = $1 RETURNING id', [id, hashSenha(b.senha)]);
    if (!r.length) return json(res, 404, { erro: 'usuário não encontrado' });
    if (id !== eu.id) await q('DELETE FROM sessoes WHERE usuario_id = $1', [id]); // derruba sessões dele
    return json(res, 200, { ok: true });
  }

  if (req.method === 'DELETE') {
    if (!id) return json(res, 400, { erro: 'falta ?id=' });
    if (id === eu.id) return json(res, 400, { erro: 'você não pode remover o próprio usuário' });
    const [{ n }] = await q('SELECT COUNT(*)::int AS n FROM usuarios');
    if (n <= 1) return json(res, 400, { erro: 'precisa sobrar pelo menos um usuário' });
    await q('DELETE FROM usuarios WHERE id = $1', [id]);
    return json(res, 200, { ok: true });
  }
  json(res, 405, { erro: 'método não suportado' });
});
