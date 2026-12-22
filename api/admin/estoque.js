import { q } from '../../lib/db.js';
import { json, lerCorpo, rota } from '../../lib/http.js';
import { usuarioDe } from '../../lib/auth.js';
import { previsoes } from '../../lib/historico.js';
import { acharItemLocal } from '../../lib/estoque.js';

async function configEstoque() {
  const [r] = await q(`SELECT valor FROM ajustes WHERE chave = 'estoque'`);
  let v = {}; try { v = r?.valor ? JSON.parse(r.valor) : {}; } catch {}
  return { cobertura_dias: 15, ...v };
}

const limpa = v => (String(v ?? '').trim() || null);
const TIPOS = ['toner', 'cilindro', 'fusor', 'kit', 'residuo', 'outro'];
const CORES = ['preto', 'ciano', 'magenta', 'amarelo', 'cor'];

// GET → itens com saldo, pendências e últimos movimentos · POST {acao, ...} → alterações
export default rota(async (req, res) => {
  const eu = await usuarioDe(req);
  if (!eu) return json(res, 401, { erro: 'faça login' });

  if (req.method === 'GET') {
    const itens = await q(`SELECT i.*, COALESCE(SUM(m.qtd) FILTER (WHERE m.situacao = 'ok'), 0)::int AS saldo,
                                  COUNT(m.id) FILTER (WHERE m.situacao = 'ok' AND m.origem = 'troca' AND m.criado_em > NOW() - INTERVAL '30 days')::int AS usados_30d,
                                  ROUND(AVG(m.rendimento) FILTER (WHERE m.situacao = 'ok' AND m.rendimento > 0 AND NOT m.suspeita))::int AS rendimento_medio,
                                  COUNT(m.rendimento) FILTER (WHERE m.situacao = 'ok' AND m.rendimento > 0 AND NOT m.suspeita)::int AS rendimento_n
                           FROM estoque_itens i LEFT JOIN estoque_mov m ON m.item_id = i.id
                           WHERE i.ativo GROUP BY i.id ORDER BY i.tipo, i.descricao`);
    const pendentes = await q(`SELECT * FROM estoque_mov WHERE situacao = 'pendente' ORDER BY criado_em DESC`);
    const movimentos = await q(`SELECT m.*, i.descricao AS item, i.codigo, n.numero AS nf, n.fornecedor
                                FROM estoque_mov m LEFT JOIN estoque_itens i ON i.id = m.item_id LEFT JOIN estoque_notas n ON n.id = m.nota_id
                                WHERE m.situacao <> 'pendente' ORDER BY m.criado_em DESC LIMIT 200`);
    const config = await configEstoque();
    const solicitacoes = await q(`SELECT * FROM solicitacoes WHERE status = 'aberta' OR criado_em > NOW() - INTERVAL '60 days' ORDER BY criado_em DESC LIMIT 30`);

    // Sugestão de solicitação à sede: cobre os próximos N dias pelo consumo e pelas trocas previstas
    const leituras = await q(`SELECT p.id, p.ip, p.apelido, l.dados, COALESCE(p.modelo_id, m.id) AS modelo_id FROM printers p JOIN leituras l ON l.printer_id = p.id
                              LEFT JOIN modelos m ON m.snmp = l.dados->>'modelo' WHERE p.ativo AND l.dados IS NOT NULL`);
    const prev = await previsoes(leituras);
    const vinculos = await q(`SELECT * FROM estoque_vinculos`);
    const previstas = {};
    for (const l of leituras) for (const [sup, pv] of Object.entries(prev[l.id] || {})) {
      if (pv.dias > config.cobertura_dias) continue;
      const it = acharItemLocal(itens, vinculos, l.dados.modelo, sup, l.modelo_id, (l.dados.suprimentos || []).find(s => s.nome === sup));
      if (it) (previstas[it.id] ||= []).push({ impressora: l.apelido || l.dados.nome || l.ip, suprimento: sup, dias: pv.dias });
    }
    const emAberto = {};
    for (const s of solicitacoes.filter(s => s.status === 'aberta')) for (const x of s.itens) emAberto[x.item_id] = (emAberto[x.item_id] || 0) + x.qtd;
    for (const i of itens) {
      const pelaMedia = Math.ceil(i.usados_30d / 30 * config.cobertura_dias);
      const prevs = previstas[i.id] || [];
      i.previstas = prevs;
      i.em_aberto = emAberto[i.id] || 0;
      i.sugerido = Math.max(0, Math.max(pelaMedia, prevs.length) + i.minimo - i.saldo - i.em_aberto);
    }
    const modelos = await q(`SELECT m.*, (SELECT COUNT(*)::int FROM printers p LEFT JOIN leituras l ON l.printer_id = p.id
                               WHERE COALESCE(p.modelo_id, (SELECT id FROM modelos x WHERE x.snmp = l.dados->>'modelo')) = m.id) AS impressoras
                             FROM modelos m ORDER BY m.nome`);
    return json(res, 200, { itens, pendentes, movimentos, solicitacoes, config, modelos });
  }
  if (req.method !== 'POST') return json(res, 405, { erro: 'método não suportado' });
  if (eu.perfil !== 'admin') return json(res, 403, { erro: 'seu usuário só pode ver o estoque' });
  const b = await lerCorpo(req);

  switch (b.acao) {
    case 'item': { // cria ou edita
      const descricao = limpa(b.descricao);
      if (!descricao) return json(res, 400, { erro: 'informe a descrição' });
      const tipo = TIPOS.includes(b.tipo) ? b.tipo : 'outro';
      const minimo = Math.max(0, parseInt(b.minimo, 10) || 0);
      const nominal = parseInt(b.rendimento_nominal, 10) > 0 ? parseInt(b.rendimento_nominal, 10) : null;
      const modelos = [...new Set((Array.isArray(b.modelos) ? b.modelos : []).map(Number).filter(Boolean))];
      const cad = modelos.length ? await q(`SELECT nome FROM modelos WHERE id = ANY($1::int[]) ORDER BY nome`, [modelos]) : [];
      const compativel = cad.length ? cad.map(m => m.nome).join(', ') : limpa(b.compativel);
      // aceita "85,90", "1.250,00" ou "85.9"
      const txt = String(b.preco ?? '').trim(), preco = Number(txt.includes(',') ? txt.replace(/\./g, '').replace(',', '.') : txt) > 0 ? Number(txt.includes(',') ? txt.replace(/\./g, '').replace(',', '.') : txt) : null;
      const vals = [limpa(b.codigo), descricao, tipo, CORES.includes(b.cor) ? b.cor : null, compativel, minimo, nominal, modelos, preco];
      if (b.id) await q(`UPDATE estoque_itens SET codigo=$2, descricao=$3, tipo=$4, cor=$5, compativel=COALESCE($6, compativel), minimo=$7, rendimento_nominal=$8, modelos=$9::int[], preco=$10 WHERE id=$1`, [b.id, ...vals]);
      else {
        const [n] = await q(`INSERT INTO estoque_itens (codigo, descricao, tipo, cor, compativel, minimo, rendimento_nominal, modelos, preco) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::int[],$9) RETURNING id`, vals);
        const ini = parseInt(b.saldo_inicial, 10) || 0;
        if (ini > 0) await q(`INSERT INTO estoque_mov (item_id, qtd, origem, obs, usuario) VALUES ($1, $2, 'ajuste', 'saldo inicial', $3)`, [n.id, ini, eu.nome]);
      }
      return json(res, 200, { ok: true });
    }
    case 'remover_item':
      await q(`UPDATE estoque_itens SET ativo = FALSE WHERE id = $1`, [b.id]);
      return json(res, 200, { ok: true });

    case 'nota': { // entrada por nota fiscal
      const itens = (b.itens || []).map(x => ({ id: Number(x.item_id), qtd: parseInt(x.qtd, 10) })).filter(x => x.id && x.qtd > 0);
      if (!itens.length) return json(res, 400, { erro: 'coloque pelo menos um item com quantidade' });
      const chave = String(b.chave || '').replace(/\D/g, '') || null;
      if (chave && chave.length !== 44) return json(res, 400, { erro: 'a chave de acesso tem 44 números' });
      const numero = limpa(b.numero), fornecedor = limpa(b.fornecedor);
      const [dup] = chave ? await q(`SELECT id FROM estoque_notas WHERE chave = $1`, [chave])
        : numero ? await q(`SELECT id FROM estoque_notas WHERE numero = $1 AND coalesce(fornecedor,'') = coalesce($2,'')`, [numero, fornecedor]) : [];
      if (dup) return json(res, 409, { erro: 'essa nota já foi lançada' });
      const [n] = await q(`INSERT INTO estoque_notas (numero, chave, fornecedor, emissao, usuario) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [numero, chave, fornecedor, b.emissao || null, eu.nome]);
      for (const x of itens) await q(`INSERT INTO estoque_mov (item_id, qtd, origem, nota_id, usuario) VALUES ($1, $2, 'nota', $3, $4)`, [x.id, x.qtd, n.id, eu.nome]);
      return json(res, 200, { ok: true });
    }
    case 'ajuste': { // saída manual, perda, contagem
      const qtd = parseInt(b.qtd, 10);
      if (!b.item_id || !qtd) return json(res, 400, { erro: 'informe item e quantidade' });
      await q(`INSERT INTO estoque_mov (item_id, qtd, origem, obs, usuario) VALUES ($1, $2, 'ajuste', $3, $4)`, [b.item_id, qtd, limpa(b.obs), eu.nome]);
      return json(res, 200, { ok: true });
    }
    case 'resolver': { // pendência de troca → escolhe o item
      const [m] = await q(`UPDATE estoque_mov SET item_id = $2, situacao = 'ok', usuario = $3 WHERE id = $1 AND situacao = 'pendente' RETURNING *`, [b.id, b.item_id, eu.nome]);
      if (!m) return json(res, 404, { erro: 'pendência não encontrada' });
      if (b.lembrar && m.suprimento) await q(`INSERT INTO estoque_vinculos (modelo, suprimento, item_id) VALUES ($1,$2,$3)
                                               ON CONFLICT (modelo, suprimento) DO UPDATE SET item_id = $3`, [m.modelo || '', m.suprimento, b.item_id]);
      return json(res, 200, { ok: true });
    }
    case 'solicitar': { // pedido à sede
      const itens = (b.itens || []).map(x => ({ item_id: Number(x.item_id), qtd: parseInt(x.qtd, 10) })).filter(x => x.item_id && x.qtd > 0);
      if (!itens.length) return json(res, 400, { erro: 'nenhum item com quantidade' });
      const cad = await q(`SELECT id, codigo, descricao FROM estoque_itens WHERE id = ANY($1::int[])`, [itens.map(x => x.item_id)]);
      const det = itens.map(x => { const c = cad.find(c => c.id === x.item_id) || {}; return { ...x, codigo: c.codigo || '', descricao: c.descricao || '?' }; });
      const [s] = await q(`INSERT INTO solicitacoes (itens, obs, usuario) VALUES ($1, $2, $3) RETURNING *`, [JSON.stringify(det), limpa(b.obs), eu.nome]);
      return json(res, 200, s);
    }
    case 'receber': { // chegou da sede: dá entrada
      const [s] = await q(`SELECT * FROM solicitacoes WHERE id = $1 AND status = 'aberta'`, [b.id]);
      if (!s) return json(res, 404, { erro: 'solicitação não encontrada ou já recebida' });
      const recebidos = (b.itens || s.itens).map(x => ({ item_id: Number(x.item_id), qtd: parseInt(x.qtd, 10) })).filter(x => x.item_id && x.qtd > 0);
      for (const x of recebidos) await q(`INSERT INTO estoque_mov (item_id, qtd, origem, obs, usuario) VALUES ($1, $2, 'sede', $3, $4)`, [x.item_id, x.qtd, `solicitação #${s.id}`, eu.nome]);
      await q(`UPDATE solicitacoes SET status = 'recebida', recebida_em = NOW() WHERE id = $1`, [s.id]);
      return json(res, 200, { ok: true });
    }
    case 'cancelar_solicitacao':
      await q(`UPDATE solicitacoes SET status = 'cancelada' WHERE id = $1 AND status = 'aberta'`, [b.id]);
      return json(res, 200, { ok: true });
    case 'config': {
      const cobertura_dias = parseInt(b.cobertura_dias, 10);
      if (!(cobertura_dias >= 3 && cobertura_dias <= 90)) return json(res, 400, { erro: 'cobertura entre 3 e 90 dias' });
      await q(`INSERT INTO ajustes (chave, valor) VALUES ('estoque', $1) ON CONFLICT (chave) DO UPDATE SET valor = $1`, [JSON.stringify({ cobertura_dias })]);
      return json(res, 200, { ok: true });
    }
    case 'modelo': { // cria ou renomeia um modelo
      const nome = limpa(b.nome);
      if (!nome) return json(res, 400, { erro: 'informe o nome do modelo' });
      if (b.id) await q(`UPDATE modelos SET nome = $2 WHERE id = $1`, [b.id, nome]);
      else {
        const snmp = limpa(b.snmp);
        try { await q(`INSERT INTO modelos (nome, snmp) VALUES ($1, $2)`, [nome, snmp]); }
        catch (e) { if (/unique|duplicate/i.test(e.message)) return json(res, 409, { erro: 'esse modelo já está cadastrado' }); throw e; }
      }
      // mantém o texto "compatível com" dos itens em dia
      await q(`UPDATE estoque_itens i SET compativel = (SELECT string_agg(m.nome, ', ' ORDER BY m.nome) FROM modelos m WHERE m.id = ANY(i.modelos))
               WHERE cardinality(i.modelos) > 0`);
      return json(res, 200, { ok: true });
    }
    case 'remover_modelo': {
      const [{ n }] = await q(`SELECT COUNT(*)::int AS n FROM estoque_itens WHERE ativo AND $1 = ANY(modelos)`, [b.id]);
      if (n) return json(res, 409, { erro: `tem ${n} item(ns) do estoque ligados a esse modelo. Tire de lá primeiro.` });
      await q(`DELETE FROM modelos WHERE id = $1`, [b.id]);
      return json(res, 200, { ok: true });
    }
    case 'ignorar':
      await q(`UPDATE estoque_mov SET situacao = 'ignorado', usuario = $2 WHERE id = $1 AND situacao = 'pendente'`, [b.id, eu.nome]);
      return json(res, 200, { ok: true });
    case 'estornar': {
      const [m] = await q(`UPDATE estoque_mov SET situacao = 'estornado', obs = trim(coalesce(obs,'') || ' (estornado por ' || $2::text || ')') WHERE id = $1 AND situacao = 'ok' RETURNING id`, [b.id, eu.nome]);
      return m ? json(res, 200, { ok: true }) : json(res, 404, { erro: 'movimento não encontrado' });
    }
  }
  json(res, 400, { erro: 'ação desconhecida' });
});
