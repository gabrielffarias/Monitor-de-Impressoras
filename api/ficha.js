import { q } from '../lib/db.js';
import { json, lerCorpo, rota } from '../lib/http.js';
import { podeVer, usuarioDe } from '../lib/auth.js';
import { previsoes } from '../lib/historico.js';
import { LIMITE_CRITICO, LIMITE_BAIXO } from '../lib/config.js';
import { usoSaude } from '../lib/relatorios.js';

// Ficha da impressora: GET ?id= (chave da TV ou login) · POST ?id= {texto} anota · POST {acao:'revisao', obs} revisão geral (só admin)
export default rota(async (req, res) => {
  const id = Number(new URL(req.url, 'http://x').searchParams.get('id'));
  if (!id) return json(res, 400, { erro: 'falta ?id=' });
  if (req.method === 'POST') {
    const eu = await usuarioDe(req);
    if (eu?.perfil !== 'admin') return json(res, 401, { erro: 'entre no admin para anotar' });
    const b = await lerCorpo(req);
    if (b.acao === 'revisao') {   // revisão geral: peças novas por dentro; o uso para decidir troca conta daqui
      const [l] = await q(`SELECT (dados->'contadores'->>'total')::bigint AS total FROM leituras WHERE printer_id = $1`, [id]);
      const obs = String(b.obs || '').trim().slice(0, 500) || null;
      await q(`INSERT INTO revisoes (printer_id, contador, obs, usuario) VALUES ($1, $2, $3, $4)`, [id, l?.total ?? null, obs, eu.nome]);
      await q(`INSERT INTO eventos (printer_id, tipo, texto, usuario) VALUES ($1, 'revisao', $2, $3)`,
        [id, `Revisão geral registrada${l?.total != null ? ` com ${Number(l.total).toLocaleString('pt-BR')} páginas no contador` : ''}${obs ? ` · ${obs}` : ''}`, eu.nome]);
      return json(res, 200, { ok: true });
    }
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
  // uso e saúde desta impressora e a posição dela no parque
  const s = await usoSaude();
  const ordem = s.impressoras.filter(x => x.nota != null).sort((a, b) => a.nota - b.nota);
  const saude = s.impressoras.find(x => x.id === id) || null;
  if (saude) saude.posicao = { pior: ordem.findIndex(x => x.id === id) + 1, de: ordem.length };
  json(res, 200, { impressora: p, previsao: prev, trocas, eventos, saude, regras: s.regras, limites: { critico: LIMITE_CRITICO, baixo: LIMITE_BAIXO }, admin: (await usuarioDe(req))?.perfil === 'admin' });
});
