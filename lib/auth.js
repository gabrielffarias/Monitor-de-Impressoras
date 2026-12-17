// Login do admin (usuário + senha) e chave do painel da TV.
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { q } from './db.js';
import { igual } from './http.js';

export function hashSenha(senha) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${scryptSync(String(senha), salt, 32).toString('hex')}`;
}
export function confereSenha(senha, guardado) {
  const [tipo, salt, h] = String(guardado || '').split('$');
  if (tipo !== 'scrypt' || !salt || !h) return false;
  const a = scryptSync(String(senha), salt, 32), b = Buffer.from(h, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
const sha = t => createHash('sha256').update(String(t)).digest('hex');

export async function criarSessao(usuarioId) {
  const token = randomBytes(32).toString('base64url');
  await q(`DELETE FROM sessoes WHERE expira_em < NOW()`);
  await q(`INSERT INTO sessoes (token_hash, usuario_id, expira_em) VALUES ($1, $2, NOW() + INTERVAL '30 days')`, [sha(token), usuarioId]);
  return token;
}
export async function encerrarSessao(req) {
  const t = req.headers['x-sessao'];
  if (t) await q('DELETE FROM sessoes WHERE token_hash = $1', [sha(t)]);
}

// Devolve o usuário logado (ou null). ADMIN_PASSWORD da Vercel continua valendo como senha de emergência.
export async function usuarioDe(req) {
  const t = req.headers['x-sessao'];
  if (t) {
    const [u] = await q(`SELECT u.id, u.nome, u.perfil FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
                         WHERE s.token_hash = $1 AND s.expira_em > NOW()`, [sha(t)]);
    if (u) return u;
  }
  if (igual(req.headers['x-senha'], process.env.ADMIN_PASSWORD)) return { id: 0, nome: 'emergência', perfil: 'admin' };
  return null;
}
// Admin = pode mexer em tudo. Usuário de perfil 'painel' (TV, celular de quem só acompanha) só vê.
export async function ehAdmin(req) { return (await usuarioDe(req))?.perfil === 'admin'; }
export async function adminDe(req) { const u = await usuarioDe(req); return u?.perfil === 'admin' ? u : null; }

export async function chaveTV() {
  const [r] = await q(`SELECT valor FROM ajustes WHERE chave = 'chave_tv'`);
  return r?.valor || process.env.VIEW_KEY || null;
}
export async function podeVer(req) {
  if (igual(req.headers['x-chave'], await chaveTV())) return true;
  return !!(await usuarioDe(req));
}
