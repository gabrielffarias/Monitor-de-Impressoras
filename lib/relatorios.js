// Uso e saúde do parque: ranking de uso, revisão geral, nota de saúde, custo por página,
// tempo de resolução e o resumo interno do mês. Usado pelo relatório do admin, pela ficha e pelo resumo do dia 1.
import { q } from './db.js';
import { lerAjuste } from './ajustes.js';

const JANELA_DIAS = 90;        // uso médio e custo olham os últimos 90 dias
const VIDA_REF = 1000000;      // páginas desde a revisão que tiram toda a nota de desgaste (1 milhão)
const n = v => (v == null ? null : Number(v));

// O que entra na nota de saúde (0 a 100) e quanto cada coisa pode tirar no máximo
export const REGRAS_NOTA = [
  { chave: 'desgaste', max: 35, texto: 'páginas desde a última revisão geral' },
  { chave: 'erros', max: 25, texto: 'erros e atolamentos nos últimos 30 dias' },
  { chave: 'antes_hora', max: 15, texto: 'suprimentos trocados antes da hora (90 dias)' },
  { chave: 'offline', max: 10, texto: 'quedas de comunicação nos últimos 30 dias' },
  { chave: 'sobrecarga', max: 15, texto: 'uso muito acima das outras impressoras' },
];

// "Zerar saúde": a partir dessa data (meia-noite de Brasília) a nota só olha o que aconteceu depois
export const inicioSaude = async () => { const d = await lerAjuste('saude_desde'); return /^\d{4}-\d{2}-\d{2}/.test(d || '') ? d : null; };
// guarda uma data (meia-noite de Brasília) ou o momento exato em que foi zerada
const msDe = d => (!d ? 0 : d.length > 10 ? Date.parse(d) : Date.parse(`${d}T00:00:00-03:00`));

export async function usoSaude() {
  const desde = await inicioSaude(), desdeMs = msDe(desde), futuro = desdeMs > Date.now();
  const imps = await q(`
    SELECT p.id, p.ip, p.apelido, p.setor, p.patrimonio, l.online,
           l.dados->>'modelo' AS modelo, l.dados->>'serial' AS serial, (l.dados->'contadores'->>'total')::bigint AS total
    FROM printers p LEFT JOIN leituras l ON l.printer_id = p.id WHERE p.ativo ORDER BY p.setor NULLS LAST, p.apelido NULLS LAST, p.ip`);
  if (!imps.length) return { impressoras: [], parque: {}, saude_desde: desde };

  const rev = await q(`SELECT DISTINCT ON (printer_id) printer_id, contador, obs, usuario, criado_em FROM revisoes ORDER BY printer_id, criado_em DESC`);
  // uso: maior contador de cada dia (é o total) nos últimos 90 dias → primeiro e último dia
  const uso = await q(`
    WITH d AS (SELECT printer_id, dia, MAX(contador) AS c FROM historico_diario
               WHERE dia >= CURRENT_DATE - ${JANELA_DIAS} AND contador IS NOT NULL GROUP BY printer_id, dia)
    SELECT printer_id, MIN(dia)::text AS ini, MAX(dia)::text AS fim,
           (ARRAY_AGG(c ORDER BY dia))[1] AS c_ini, (ARRAY_AGG(c ORDER BY dia DESC))[1] AS c_fim
    FROM d GROUP BY printer_id`);
  const trocas = await q(`
    SELECT m.printer_id, i.tipo, m.suprimento, m.suspeita, m.qtd, i.preco, m.criado_em
    FROM estoque_mov m LEFT JOIN estoque_itens i ON i.id = m.item_id
    WHERE m.origem = 'troca' AND m.situacao IN ('ok', 'pendente') AND m.criado_em >= NOW() - INTERVAL '365 days'`);
  const ev = await q(`
    SELECT printer_id,
           COUNT(*) FILTER (WHERE tipo = 'erro') AS erros,
           COUNT(*) FILTER (WHERE tipo = 'erro' AND texto ~* '(jam|atolad)') AS atolamentos,
           COUNT(*) FILTER (WHERE tipo = 'offline') AS offline
    FROM eventos WHERE criado_em >= GREATEST(NOW() - INTERVAL '30 days', $1::timestamptz) GROUP BY printer_id`, [new Date(desdeMs).toISOString()]);
  // contagem nova: contador do primeiro dia a partir da data (quando a data é futura, ainda não tem) e uso só desde lá (sobrecarga)
  const base0 = desde && !futuro ? await q(`SELECT DISTINCT ON (printer_id) printer_id, contador FROM historico_diario
      WHERE dia >= $1::date AND contador IS NOT NULL ORDER BY printer_id, dia, contador`, [desde.slice(0, 10)]) : [];
  const usoNovo = desde ? (futuro ? [] : await q(`
    WITH d AS (SELECT printer_id, dia, MAX(contador) AS c FROM historico_diario
               WHERE dia >= GREATEST(CURRENT_DATE - ${JANELA_DIAS}, $1::date) AND contador IS NOT NULL GROUP BY printer_id, dia)
    SELECT printer_id, MIN(dia)::text AS ini, MAX(dia)::text AS fim,
           (ARRAY_AGG(c ORDER BY dia))[1] AS c_ini, (ARRAY_AGG(c ORDER BY dia DESC))[1] AS c_fim
    FROM d GROUP BY printer_id`, [desde.slice(0, 10)])) : null;

  const porId = (lista, k = 'printer_id') => Object.fromEntries(lista.map(r => [r[k], r]));
  const R = porId(rev.filter(r => Date.parse(r.criado_em) >= desdeMs)), U = porId(uso), E = porId(ev), B0 = porId(base0), UN = usoNovo && porId(usoNovo);
  const mediaDe = u => { if (!u) return null; const d = (Date.parse(u.fim) - Date.parse(u.ini)) / 86400000; return d >= 7 ? Math.round(Math.max(0, n(u.c_fim) - n(u.c_ini)) / d * 30) : null; };
  const dias90 = Date.now() - JANELA_DIAS * 86400000;

  const linhas = imps.map(p => {
    const r = R[p.id], u = U[p.id], e = E[p.id] || {};
    const total = n(p.total);
    // revisão geral: conta a partir do contador daquele dia (se a máquina foi trocada e o contador é menor, ignora)
    const base = r && total != null && n(r.contador) != null && total >= n(r.contador) ? n(r.contador) : null;
    const b0 = B0[p.id] && total != null && total >= n(B0[p.id].contador) ? n(B0[p.id].contador) : null;
    const desdeRevisao = total == null ? null : base != null ? total - base : futuro ? 0 : desde ? total - (b0 ?? total) : total;
    let mediaMes = null, diasUso = 0;
    if (u) {
      diasUso = (Date.parse(u.fim) - Date.parse(u.ini)) / 86400000;
      if (diasUso >= 7) mediaMes = Math.round(Math.max(0, n(u.c_fim) - n(u.c_ini)) / diasUso * 30);
    }
    const t = trocas.filter(x => x.printer_id === p.id);
    const t90 = t.filter(x => Date.parse(x.criado_em) >= dias90);
    const t90n = t90.filter(x => Date.parse(x.criado_em) >= desdeMs);
    const ehToner = x => x.tipo === 'toner' || (!x.tipo && /toner/i.test(x.suprimento || '') && !/waste|res[ií]duo|recipiente/i.test(x.suprimento || ''));
    // custo: preço do item × quantidade, nas trocas dos últimos 90 dias ÷ páginas no mesmo período
    const comPreco = t90.filter(x => n(x.preco) > 0);
    const custo90 = comPreco.reduce((s, x) => s + n(x.preco) * Math.abs(n(x.qtd) || 1), 0);
    const paginas90 = u && diasUso >= 7 ? Math.max(0, n(u.c_fim) - n(u.c_ini)) : null;
    return {
      id: p.id, ip: p.ip, apelido: p.apelido, setor: p.setor, patrimonio: p.patrimonio, modelo: p.modelo, serial: p.serial, online: p.online,
      total, desde_revisao: desdeRevisao,
      revisao: r && base != null ? { contador: n(r.contador), data: r.criado_em, obs: r.obs, usuario: r.usuario } : null,
      media_mes: mediaMes,
      trocas_12m: { toner: t.filter(ehToner).length, pecas: t.filter(x => !ehToner(x)).length, antes_da_hora: t.filter(x => x.suspeita).length },
      antes_hora_90: t90n.filter(x => x.suspeita).length,
      media_nota: UN ? mediaDe(UN[p.id]) : mediaMes,
      erros_30: n(e.erros) || 0, atolamentos_30: n(e.atolamentos) || 0, offline_30: n(e.offline) || 0,
      custo: { periodo_dias: JANELA_DIAS, total: Math.round(custo90 * 100) / 100, paginas: paginas90,
               por_pagina: paginas90 && custo90 ? custo90 / paginas90 : null, trocas_sem_preco: t90.length - comPreco.length },
    };
  });

  // nota de saúde
  const medias = linhas.map(l => l.media_nota).filter(v => v != null).sort((a, b) => a - b);
  const mediana = medias.length ? medias[Math.floor(medias.length / 2)] : null;
  for (const l of linhas) {
    const perdas = {
      desgaste: l.desde_revisao == null ? 0 : Math.min(35, l.desde_revisao / VIDA_REF * 35),
      erros: Math.min(25, l.erros_30 * 3 + l.atolamentos_30 * 2),
      antes_hora: Math.min(15, l.antes_hora_90 * 5),
      offline: Math.min(10, l.offline_30 * 2),
      sobrecarga: mediana && medias.length >= 4 && l.media_nota > mediana * 2 ? Math.min(15, (l.media_nota / mediana - 2) * 7.5 + 5) : 0,
    };
    l.nota = l.total == null && !l.erros_30 ? null : Math.max(0, Math.round(100 - Object.values(perdas).reduce((a, b) => a + b, 0)));
    l.perdas = Object.fromEntries(Object.entries(perdas).map(([k, v]) => [k, Math.round(v)]));
    l.situacao = l.nota == null ? null : l.nota >= 80 ? 'boa' : l.nota >= 60 ? 'atenção' : 'ruim';
  }
  const comNota = linhas.filter(l => l.nota != null);
  const custoTotal = linhas.reduce((s, l) => s + l.custo.total, 0), pagTotal = linhas.reduce((s, l) => s + (l.custo.paginas || 0), 0);
  return {
    impressoras: linhas, regras: REGRAS_NOTA, vida_ref: VIDA_REF, saude_desde: desde,
    parque: {
      nota_media: comNota.length ? Math.round(comNota.reduce((s, l) => s + l.nota, 0) / comNota.length) : null,
      ruins: comNota.filter(l => l.situacao === 'ruim').length, atencao: comNota.filter(l => l.situacao === 'atenção').length,
      mediana_mes: mediana, custo_90: Math.round(custoTotal * 100) / 100, paginas_90: pagTotal,
      custo_por_pagina: pagTotal && custoTotal ? custoTotal / pagTotal : null,
      trocas_sem_preco: linhas.reduce((s, l) => s + l.custo.trocas_sem_preco, 0),
    },
  };
}

// Tempo de resolução no mês: quanto os problemas ficaram até sumir
export async function tempoResolucao(mes) {
  const ini = `${mes}-01`;
  const r = await q(`
    SELECT r.printer_id, p.apelido, p.ip, p.setor, r.mensagem, r.inicio, r.fim, r.minutos
    FROM resolucoes r JOIN printers p ON p.id = r.printer_id
    WHERE r.fim >= ($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'
      AND r.fim < (($1::date) + INTERVAL '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo'
    ORDER BY r.fim DESC`, [ini]);
  const med = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const porImp = {};
  for (const x of r) (porImp[x.printer_id] ||= { printer_id: x.printer_id, apelido: x.apelido, ip: x.ip, setor: x.setor, minutos: [] }).minutos.push(x.minutos);
  return {
    total: r.length, media_min: r.length ? Math.round(r.reduce((s, x) => s + x.minutos, 0) / r.length) : null, mediana_min: med(r.map(x => x.minutos)),
    por_impressora: Object.values(porImp).map(i => ({ ...i, ocorrencias: i.minutos.length, media_min: Math.round(i.minutos.reduce((a, b) => a + b, 0) / i.minutos.length), minutos: undefined }))
      .sort((a, b) => b.media_min - a.media_min),
    ultimos: r.slice(0, 30),
  };
}

// Páginas no mês por impressora (fechamento de contadores)
export async function paginasMes(mes) {
  const r = await q(`SELECT c.printer_id, p.apelido, p.ip, p.setor, c.ini, c.fim FROM contadores_mes c JOIN printers p ON p.id = c.printer_id WHERE c.mes = $1::date`, [`${mes}-01`]);
  const d = (a, b, k) => (a?.[k] != null && b?.[k] != null ? Math.max(0, Number(b[k]) - Number(a[k])) : 0);
  return r.map(x => ({ printer_id: x.printer_id, apelido: x.apelido, ip: x.ip, setor: x.setor,
    total: d(x.ini, x.fim, 'total'), pb: d(x.ini, x.fim, 'a4_pb') + d(x.ini, x.fim, 'a3_pb'), cor: d(x.ini, x.fim, 'a4_cor') + d(x.ini, x.fim, 'a3_cor') }));
}

const NOME_MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const fmt = v => Number(v || 0).toLocaleString('pt-BR');
const real = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Resumo interno do mês que passou (vai no Telegram e no celular no dia 1). Saúde do contrato, não é para o cliente.
export async function resumoMensal(mes, comResolucao) {
  const pags = await paginasMes(mes);
  if (!pags.length) return null;
  const s = await usoSaude();
  const [{ custo }] = await q(`
    SELECT COALESCE(SUM(i.preco * ABS(m.qtd)), 0) AS custo FROM estoque_mov m JOIN estoque_itens i ON i.id = m.item_id
    WHERE m.origem = 'troca' AND m.situacao IN ('ok', 'pendente')
      AND m.criado_em >= ($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'
      AND m.criado_em < (($1::date) + INTERVAL '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo'`, [`${mes}-01`]);
  const [{ antes }] = await q(`SELECT COUNT(*) FILTER (WHERE suspeita) AS antes FROM estoque_mov WHERE origem = 'troca' AND situacao IN ('ok','pendente')
      AND criado_em >= ($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo' AND criado_em < (($1::date) + INTERVAL '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo'`, [`${mes}-01`]);
  const tot = pags.reduce((a, x) => a + x.total, 0), pb = pags.reduce((a, x) => a + x.pb, 0), cor = pags.reduce((a, x) => a + x.cor, 0);
  const porEd = {};
  for (const x of pags) porEd[x.setor || 'Sem edifício'] = (porEd[x.setor || 'Sem edifício'] || 0) + x.total;
  const top = [...pags].sort((a, b) => b.total - a.total).slice(0, 3);
  const ruins = s.impressoras.filter(l => l.situacao === 'ruim').sort((a, b) => a.nota - b.nota).slice(0, 5);
  const nome = l => l.apelido || l.ip;
  const [a, m] = mes.split('-');
  const res = comResolucao ? await tempoResolucao(mes) : null;
  const custoN = Number(custo);
  const linhas = [
    `📊 <b>Resumo de ${NOME_MES[Number(m) - 1]} de ${a}</b> (uso interno)`,
    '',
    `<b>Páginas:</b> ${fmt(tot)} (P&B ${fmt(pb)} · cor ${fmt(cor)})`,
    ...Object.entries(porEd).sort((x, y) => y[1] - x[1]).map(([e, v]) => `   ${e}: ${fmt(v)}`),
    `<b>Mais usadas:</b> ${top.map(x => `${nome(x)} (${fmt(x.total)})`).join(', ')}`,
    `<b>Custo de suprimentos:</b> ${real(custoN)}${tot && custoN ? ` · ${real(custoN / tot).replace('R$', 'R$ ')} por página` : ''}${s.parque.trocas_sem_preco ? ` (${s.parque.trocas_sem_preco} trocas sem preço cadastrado)` : ''}`,
    `<b>Trocas antes da hora:</b> ${antes}`,
    `<b>Saúde do parque:</b> nota média ${s.parque.nota_media ?? '—'} · ${s.parque.ruins} ruim(ns) · ${s.parque.atencao} em atenção`,
    ...(ruins.length ? ['<b>Precisam de atenção:</b>', ...ruins.map(l => `   ${nome(l)}: nota ${l.nota}`)] : []),
    ...(res && res.total ? [`<b>Tempo de resolução:</b> ${res.total} ocorrências · mediana ${res.mediana_min} min`] : []),
  ];
  const texto = `${fmt(tot)} páginas · ${real(custoN)} em suprimentos · nota média ${s.parque.nota_media ?? '—'}${s.parque.ruins ? ` · ${s.parque.ruins} impressora(s) com saúde ruim` : ''}`;
  return { html: linhas.join('\n'), titulo: `📊 Resumo de ${NOME_MES[Number(m) - 1]}`, texto };
}
