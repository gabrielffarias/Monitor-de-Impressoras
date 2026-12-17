import { q } from '../lib/db.js';
import { json, lerCorpo, rota } from '../lib/http.js';
import { podeVer, usuarioDe } from '../lib/auth.js';
import { previsoes } from '../lib/historico.js';
import { LIMITE_CRITICO, LIMITE_BAIXO } from '../lib/config.js';

// Ficha da impressora: GET ?id= (chave da TV ou login) · POST ?id= {texto} anota (só com login)
export default rota(async (req, res) => {
  const id = Number(new URL(req.url, 'http://x').searchParams.get('id'));
  if (!id) return json(res, 400, { erro: 'falta ?id=' });
  if (req.method === 'POST') {
    const eu = await usuarioDe(req);
    if (eu?.perfil !== 'admin') return json(res, 401, { erro: 'entre no admin para anotar' });
    const b = await lerCorpo(req);
    const texto = String(b.texto || '').trim();
    if (!texto) return json(res, 400, { erro: 'escreva a anotação' });
    await q(`INSERT INTO eventos (printer_id, tipo, texto, usuario) VALUES ($1, 'nota', $2, $3)`, [id, texto.slice(0, 1000), eu.nome]);
    return json(res, 200, { ok: true });
  }
  if (!(await podeVer(req))) return json(res, 401, { erro: 'chave inválida' });
  const [p] = await q(`SELECT p.*, l.online, l.dados, l.atualizado_em, l.visto_online_em FROM printers p LEFT JOIN leituras l ON l.printer_id = p.id WHERE p.id = $1`, [id]);
  if (!p) return json(res, 404, { erro: 'impressora não encontrada' });
  const trocas = await q(`SELECT m.*, i.descricao AS item, i.rendimento_nominal FROM estoque_mov m LEFT JOIN estoque_itens i ON i.id = m.item_id
                          WHERE m.printer_id = $1 AND m.origem = 'troca' AND m.situacao <> 'ignorado' ORDER BY m.criado_em DESC LIMIT 100`, [id]);
  const eventos = await q(`SELECT * FROM eventos WHERE printer_id = $1 ORDER BY criado_em DESC LIMIT 200`, [id]);
  const prev = p.dados ? (await previsoes([p]))[id] || {} : {};
  json(res, 200, { impressora: p, previsao: prev, trocas, eventos, limites: { critico: LIMITE_CRITICO, baixo: LIMITE_BAIXO }, admin: (await usuarioDe(req))?.perfil === 'admin' });
});
