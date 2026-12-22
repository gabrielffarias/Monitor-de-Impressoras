import { q } from '../../lib/db.js';
import { json, lerCorpo, rota } from '../../lib/http.js';
import { ehAdmin, usuarioDe } from '../../lib/auth.js';

const IP = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const limpa = v => (v === undefined ? undefined : (String(v ?? '').trim() || null));

// Cadastro de impressoras: GET lista, POST adiciona, PATCH edita (?id=), DELETE remove (?id=)
export default rota(async (req, res) => {
  if (!(await ehAdmin(req))) return json(res, 401, { erro: 'faça login' });
  const id = Number(new URL(req.url, 'http://x').searchParams.get('id')) || null;

  if (req.method === 'GET') {
    const lista = await q(`SELECT p.*, l.online, l.atualizado_em, l.dados, l.dados->>'nome' AS nome_snmp, l.dados->>'modelo' AS modelo, l.dados->>'serial' AS serial, l.dados->>'mac' AS mac,
                                  COALESCE(mp.nome, ma.nome) AS modelo_nome
                           FROM printers p LEFT JOIN leituras l ON l.printer_id = p.id
                           LEFT JOIN modelos mp ON mp.id = p.modelo_id LEFT JOIN modelos ma ON ma.snmp = l.dados->>'modelo'
                           ORDER BY p.setor NULLS LAST, p.ip`);
    if (new URL(req.url, 'http://x').searchParams.get('com') === 'modelos')
      return json(res, 200, { impressoras: lista, modelos: await q(`SELECT id, nome, snmp FROM modelos ORDER BY nome`),
                              edificios: await q(`SELECT id, nome FROM edificios ORDER BY nome`) });
    return json(res, 200, lista);
  }

  if (req.method === 'POST') {
    const b = await lerCorpo(req);
    // lista de edifícios: criar, renomear (leva as impressoras junto) e remover (só se vazio)
    if (b.acao === 'edificio') {
      const nome = limpa(b.nome);
      if (!nome) return json(res, 400, { erro: 'informe o nome do edifício' });
      try {
        if (b.id) {
          const [antigo] = await q(`SELECT nome FROM edificios WHERE id = $1`, [b.id]);
          if (!antigo) return json(res, 404, { erro: 'edifício não encontrado' });
          await q(`UPDATE edificios SET nome = $2 WHERE id = $1`, [b.id, nome]);
          await q(`UPDATE printers SET setor = $2 WHERE setor = $1`, [antigo.nome, nome]);
        } else await q(`INSERT INTO edificios (nome) VALUES ($1)`, [nome]);
      } catch (e) {
        if (/unique|duplicate/i.test(e.message)) return json(res, 409, { erro: 'já existe um edifício com esse nome' });
        throw e;
      }
      return json(res, 200, { ok: true, nome });
    }
    if (b.acao === 'remover_edificio') {
      const [e] = await q(`SELECT nome FROM edificios WHERE id = $1`, [b.id]);
      if (!e) return json(res, 404, { erro: 'edifício não encontrado' });
      const [{ n }] = await q(`SELECT COUNT(*)::int AS n FROM printers WHERE setor = $1`, [e.nome]);
      if (n) return json(res, 409, { erro: `tem ${n} impressora(s) nesse edifício. Mude elas de edifício primeiro.` });
      await q(`DELETE FROM edificios WHERE id = $1`, [b.id]);
      return json(res, 200, { ok: true });
    }
    const ips = String(b.ip || '').split(/[\s,;]+/).filter(Boolean); // aceita vários IPs de uma vez
    if (!ips.length) return json(res, 400, { erro: 'informe o IP' });
    const ruins = ips.filter(x => !IP.test(x));
    if (ruins.length) return json(res, 400, { erro: `IP inválido: ${ruins.join(', ')}` });
    const criadas = [], repetidas = [];
    for (const ip of ips) {
      const um = ips.length === 1; // apelido/patrimônio só fazem sentido para uma impressora
      const r = await q(`INSERT INTO printers (ip, apelido, setor, patrimonio, observacao) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (ip) DO NOTHING RETURNING id`,
        [ip, um ? limpa(b.apelido) : null, limpa(b.setor), um ? limpa(b.patrimonio) : null, um ? limpa(b.observacao) : null]);
      (r.length ? criadas : repetidas).push(ip);
    }
    return json(res, 201, { criadas, repetidas });
  }

  if (req.method === 'PATCH') {
    if (!id) return json(res, 400, { erro: 'falta ?id=' });
    const b = await lerCorpo(req);
    if (b.ip !== undefined && !IP.test(String(b.ip).trim())) return json(res, 400, { erro: 'IP inválido' });
    const [antes] = await q('SELECT ip, apelido, setor FROM printers WHERE id = $1', [id]);
    if (!antes) return json(res, 404, { erro: 'não encontrada' });
    try {
      await q(`UPDATE printers SET ip = COALESCE($2, ip),
                 apelido = CASE WHEN $3::boolean THEN $4 ELSE apelido END,
                 setor = CASE WHEN $5::boolean THEN $6 ELSE setor END,
                 ativo = COALESCE($7, ativo),
                 patrimonio = CASE WHEN $8::boolean THEN $9 ELSE patrimonio END,
                 observacao = CASE WHEN $10::boolean THEN $11 ELSE observacao END,
                 modelo_id = CASE WHEN $12::boolean THEN $13::int ELSE modelo_id END WHERE id = $1`,
        [id, b.ip ? String(b.ip).trim() : null, b.apelido !== undefined, limpa(b.apelido), b.setor !== undefined, limpa(b.setor),
         typeof b.ativo === 'boolean' ? b.ativo : null,
         b.patrimonio !== undefined, limpa(b.patrimonio), b.observacao !== undefined, limpa(b.observacao),
         b.modelo_id !== undefined, Number(b.modelo_id) || null]);
    } catch (e) {
      if (/unique|duplicate/i.test(e.message)) return json(res, 409, { erro: 'já existe impressora com esse IP' });
      throw e;
    }
    // histórico do equipamento: mudança de lugar, de nome ou de IP fica na ficha
    const eu = await usuarioDe(req), mud = [];
    if (b.setor !== undefined && (limpa(b.setor) || null) !== (antes.setor || null)) mud.push(`edifício: ${antes.setor || '—'} → ${limpa(b.setor) || '—'}`);
    if (b.apelido !== undefined && (limpa(b.apelido) || null) !== (antes.apelido || null)) mud.push(`local/apelido: ${antes.apelido || '—'} → ${limpa(b.apelido) || '—'}`);
    if (b.ip && String(b.ip).trim() !== antes.ip) mud.push(`IP: ${antes.ip} → ${String(b.ip).trim()}`);
    if (mud.length) await q(`INSERT INTO eventos (printer_id, tipo, texto, usuario) VALUES ($1, 'mudanca', $2, $3)`, [id, 'Mudou ' + mud.join(' · '), eu?.nome || null]);
    // Trocou o IP = outra máquina: zera leitura e alertas antigos
    if (b.ip && String(b.ip).trim() !== antes.ip) {
      await q('DELETE FROM leituras WHERE printer_id = $1', [id]);
      await q('DELETE FROM alertas WHERE printer_id = $1', [id]);
    }
    return json(res, 200, { ok: true });
  }

  if (req.method === 'DELETE') {
    if (!id) return json(res, 400, { erro: 'falta ?id=' });
    await q('DELETE FROM printers WHERE id = $1', [id]);
    return json(res, 200, { ok: true });
  }

  json(res, 405, { erro: 'método não suportado' });
});
