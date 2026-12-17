// Estoque: detecção de troca de suprimento e baixa automática.
import { q } from './db.js';

export const normCod = s => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '');

// Xerox costuma mandar o part number na descrição: "Drum Cartridge Kit, PN 108R01121"
export function pnDe(nome) {
  const m = String(nome || '').match(/\bP\/?N[\s:#.]*([0-9A-Z][0-9A-Z-]{4,})/i);
  return m ? normCod(m[1]) : null;
}

// Troca = subiu pelo menos 30 pontos de uma leitura para a outra.
// Suspeita = foi trocado ainda com mais de 15% (desperdício ou levado para outro lugar).
export const LIMITE_SUSPEITA = 15;
export function detectarTrocas(antes, depois) {
  if (!antes?.suprimentos || !depois?.suprimentos) return [];
  const velhos = new Map(antes.suprimentos.map(s => [s.nome, s]));
  const out = [];
  for (const s of depois.suprimentos) {
    const v = velhos.get(s.nome);
    if (!v || v.pct === null || s.pct === null || s.tipo === 'outro') continue;
    if (s.pct - v.pct >= 30) out.push({ nome: s.nome, tipo: s.tipo, cor: s.cor, de: v.pct, para: s.pct, suspeita: v.pct > LIMITE_SUSPEITA });
  }
  return out;
}

// Tipo e cor do suprimento no mesmo vocabulário do cadastro do estoque
const TIPO_ITEM = { toner: 'toner', cilindro: 'cilindro', fusor: 'fusor', residuo: 'residuo' };
export function tipoCorDe(sup) {
  const tipo = TIPO_ITEM[sup.tipo] || (/kit|maintenance|manuten/i.test(sup.nome || '') ? 'kit' : null);
  const cor = sup.cor || (/colou?r|cmy\b/i.test(sup.nome || '') ? 'cor' : null);
  return { tipo, cor };
}
const casaModelo = (i, modeloId, sup) => {
  const { tipo, cor } = tipoCorDe(sup);
  return modeloId && tipo && (i.modelos || []).includes(modeloId) && i.tipo === tipo && (i.cor || null) === cor;
};

// Ordem: código da peça na descrição → vínculo aprendido → modelo + tipo + cor (se der um item só)
export async function acharItem(modelo, sup, modeloId) {
  const pn = pnDe(sup.nome);
  if (pn) {
    const [i] = await q(`SELECT * FROM estoque_itens WHERE ativo AND regexp_replace(upper(coalesce(codigo,'')), '[^0-9A-Z]', '', 'g') = $1 LIMIT 1`, [pn]);
    if (i) return i;
  }
  const [v] = await q(`SELECT i.* FROM estoque_vinculos v JOIN estoque_itens i ON i.id = v.item_id
                       WHERE i.ativo AND v.modelo = $1 AND v.suprimento = $2`, [modelo || '', sup.nome]);
  if (v) return v;
  if (!modeloId && modelo) [{ id: modeloId } = {}] = await q(`SELECT id FROM modelos WHERE snmp = $1`, [modelo]);
  if (!modeloId) return null;
  const cands = (await q(`SELECT * FROM estoque_itens WHERE ativo AND $1 = ANY(modelos)`, [modeloId])).filter(i => casaModelo(i, modeloId, sup));
  return cands.length === 1 ? cands[0] : null;
}

export async function saldoDe(itemId) {
  const [r] = await q(`SELECT COALESCE(SUM(qtd), 0)::int AS saldo FROM estoque_mov WHERE item_id = $1 AND situacao = 'ok'`, [itemId]);
  return r.saldo;
}

// Registra a saída de uma troca. Sem item ligado, fica pendente para alguém escolher no admin.
// Rendimento = páginas entre esta troca e a troca anterior do mesmo suprimento na mesma impressora.
export async function registrarTroca(p, d, t, contador) {
  const item = await acharItem(d.modelo, t, p.modelo_id);
  const equipamento = [p.apelido || d.nome || p.ip, p.ip].join(' · ');
  let rendimento = null;
  if (contador != null) {
    const [ant] = await q(`SELECT contador FROM estoque_mov WHERE printer_id = $1 AND suprimento = $2 AND origem = 'troca'
                           AND contador IS NOT NULL AND situacao IN ('ok', 'pendente') ORDER BY criado_em DESC LIMIT 1`, [p.id, t.nome]);
    if (ant && contador > ant.contador) rendimento = Number(contador) - Number(ant.contador);
  }
  await q(`INSERT INTO estoque_mov (item_id, qtd, origem, printer_id, equipamento, modelo, suprimento, obs, usuario, situacao, contador, rendimento, suspeita)
           VALUES ($1, -1, 'troca', $2, $3, $4, $5, $6, 'agente', $7, $8, $9, $10)`,
    [item?.id || null, p.id, equipamento, d.modelo || '', t.nome, `${Math.round(t.de)}% → ${Math.round(t.para)}%${t.suspeita ? ' · trocado antes da hora' : ''}`, item ? 'ok' : 'pendente', contador, rendimento, !!t.suspeita]);
  if (!item) return { item: null, rendimento };
  return { item, saldo: await saldoDe(item.id), rendimento };
}

// Mesmo critério do acharItem, mas sem ir ao banco (para calcular muitas de uma vez)
export function acharItemLocal(itens, vinculos, modelo, nomeSup, modeloId, sup) {
  const pn = pnDe(nomeSup);
  if (pn) { const i = itens.find(i => normCod(i.codigo) === pn); if (i) return i; }
  const v = vinculos.find(v => v.modelo === (modelo || '') && v.suprimento === nomeSup);
  if (v) return itens.find(i => i.id === v.item_id) || null;
  if (!sup) return null;
  const cands = itens.filter(i => casaModelo(i, modeloId, sup));
  return cands.length === 1 ? cands[0] : null;
}

// Nome curto a partir do que a impressora informa: "Xerox VersaLink C620 ..." → "C620"
export function nomeCurtoModelo(snmp) {
  const m = String(snmp || '').match(/\b([A-Z]{0,2}\d{3,5}[A-Z]{0,2})\b/);
  return m ? m[1] : String(snmp || '').trim().slice(0, 40);
}
