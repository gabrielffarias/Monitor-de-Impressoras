// Histórico diário (pouco dado) para previsão de troca, e eventos da ficha da impressora.
import { q } from './db.js';

// Contador de páginas que gasta aquele suprimento: cor gasta páginas coloridas, o resto gasta o total.
export function contadorPara(sup, d) {
  const k = d?.contadores || {};
  const cor = sup.cor && sup.cor !== 'preto' ? sup.cor : /cyan|ciano|magenta|yellow|amarelo|colou?r/i.test(sup.nome || '') ? 'cor' : null;
  if (cor && k.a4_cor != null) return (k.a4_cor || 0) + (k.a3_cor || 0) * 2;
  return k.total ?? null;
}

// Grava a leitura do dia (uma linha por suprimento, sobrescrita ao longo do dia) num único comando.
export async function gravarDiario(linhas) {
  if (!linhas.length) return;
  await q(`INSERT INTO historico_diario (printer_id, dia, suprimento, pct, contador)
           SELECT x.printer_id, (NOW() AT TIME ZONE 'America/Sao_Paulo')::date, x.suprimento, x.pct, x.contador
           FROM jsonb_to_recordset($1::jsonb) AS x(printer_id int, suprimento text, pct real, contador bigint)
           ON CONFLICT (printer_id, dia, suprimento) DO UPDATE SET pct = EXCLUDED.pct, contador = EXCLUDED.contador`,
    [JSON.stringify(linhas)]);
}

export async function gravarEventos(evs) {
  if (!evs.length) return;
  await q(`INSERT INTO eventos (printer_id, tipo, texto, usuario)
           SELECT x.printer_id, x.tipo, x.texto, x.usuario FROM jsonb_to_recordset($1::jsonb) AS x(printer_id int, tipo text, texto text, usuario text)`,
    [JSON.stringify(evs)]);
}

export async function limpezaOcasional() {
  if (Math.random() > 0.02) return; // ~1 a cada 50 ciclos
  await q(`DELETE FROM historico_diario WHERE dia < CURRENT_DATE - 45`);
  await q(`DELETE FROM eventos WHERE criado_em < NOW() - INTERVAL '365 days'`);
}

// Previsão: quantos dias até o suprimento chegar a 0, pela queda média desde a última troca.
// Precisa de pelo menos 3 dias de histórico com queda.
export function preverDias(serie, pctAgora) {
  // serie: [{dia, pct}] em ordem
  let ini = 0;
  for (let i = 1; i < serie.length; i++) if (serie[i].pct - serie[i - 1].pct >= 20) ini = i; // houve troca: começa dali
  const s = serie.slice(ini).filter(x => x.pct !== null);
  if (s.length < 2 || pctAgora === null) return null;
  const a = s[0], b = s[s.length - 1];
  const dias = (new Date(b.dia) - new Date(a.dia)) / 86400000;
  const queda = a.pct - b.pct;
  if (dias < 3 || queda <= 0.5) return null;
  const porDia = queda / dias;
  return { dias: Math.max(0, Math.round(pctAgora / porDia)), porDia: Math.round(porDia * 100) / 100 };
}

// Previsões de várias impressoras: { printer_id: { suprimento: {dias, porDia} } }
export async function previsoes(leituras) {
  const ids = leituras.map(l => l.id);
  if (!ids.length) return {};
  const rows = await q(`SELECT printer_id, dia::text AS dia, suprimento, pct FROM historico_diario
                        WHERE printer_id = ANY($1::int[]) AND dia >= CURRENT_DATE - 30 ORDER BY dia`, [ids]);
  const series = {};
  for (const r of rows) ((series[r.printer_id] ||= {})[r.suprimento] ||= []).push(r);
  const out = {};
  for (const l of leituras) {
    for (const s of l.dados?.suprimentos || []) {
      const p = preverDias(series[l.id]?.[s.nome] || [], s.pct);
      if (p) (out[l.id] ||= {})[s.nome] = p;
    }
  }
  return out;
}
