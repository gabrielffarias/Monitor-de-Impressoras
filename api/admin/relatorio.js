import { q } from '../../lib/db.js';
import { json, rota, lerCorpo } from '../../lib/http.js';
import { adminDe } from '../../lib/auth.js';
import { usoSaude, tempoResolucao } from '../../lib/relatorios.js';
import { tempoResolucaoLigado, gravarAjuste } from '../../lib/ajustes.js';

// Relatório interno: GET ?mes=2026-12 → páginas e trocas por impressora no mês, fechamento de contadores,
// uso dos últimos 7 dias (parada / sobrecarregada) e trocas antes da hora.
export default rota(async (req, res) => {
  if (!(await adminDe(req))) return json(res, 401, { erro: 'faça login' });
  // POST {acao:'zerar_saude', desde:'YYYY-MM-DD'}: todas voltam para 100 e a nota conta só a partir dessa data.
  // Se a data é hoje ou já passou, registra também uma revisão geral em cada impressora com o contador de agora.
  if (req.method === 'POST') {
    const u = await adminDe(req), b = await lerCorpo(req);
    if (b.acao !== 'zerar_saude') return json(res, 400, { erro: 'ação desconhecida' });
    const [{ hoje }] = await q(`SELECT to_char(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS hoje`);
    const desde = b.desde || hoje;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || isNaN(Date.parse(desde))) return json(res, 400, { erro: 'data inválida' });
    await gravarAjuste('saude_desde', desde === hoje ? new Date().toISOString() : desde); // hoje = a partir de agora
    if (desde <= hoje) await q(`INSERT INTO revisoes (printer_id, contador, obs, usuario)
      SELECT p.id, (l.dados->'contadores'->>'total')::bigint, 'Saúde zerada (contagem nova)', $1
      FROM printers p LEFT JOIN leituras l ON l.printer_id = p.id WHERE p.ativo`, [u.usuario || u.nome || null]);
    return json(res, 200, { ok: true, desde });
  }
  const u = new URL(req.url, 'http://x');
  const [{ atual }] = await q(`SELECT to_char(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS atual`);
  const mes = /^\d{4}-\d{2}$/.test(u.searchParams.get('mes') || '') ? u.searchParams.get('mes') : atual;
  const ini = `${mes}-01`;
  // ?secao=saude: ranking de uso, nota de saúde, custo por página e tempo de resolução
  if (u.searchParams.get('secao') === 'saude') {
    const ligado = await tempoResolucaoLigado();
    return json(res, 200, { mes, ...(await usoSaude()), tempo_resolucao_ligado: ligado, resolucao: ligado ? await tempoResolucao(mes) : null });
  }

  const meses = (await q(`SELECT DISTINCT to_char(mes, 'YYYY-MM') AS m FROM contadores_mes ORDER BY 1 DESC`)).map(r => r.m);
  if (!meses.includes(atual)) meses.unshift(atual);

  const imps = await q(`
    SELECT p.id, p.ip, p.apelido, p.setor, p.patrimonio, p.ativo, l.dados->>'modelo' AS modelo, l.dados->>'serial' AS serial, l.dados->>'nome' AS nome_snmp,
           l.online, c.ini, c.ini_em, c.fim, c.fim_em
    FROM printers p LEFT JOIN leituras l ON l.printer_id = p.id
    LEFT JOIN contadores_mes c ON c.printer_id = p.id AND c.mes = $1::date
    ORDER BY p.setor NULLS LAST, p.apelido NULLS LAST, p.ip`, [ini]);

  const trocas = await q(`
    SELECT m.printer_id, m.suprimento, m.obs, m.suspeita, m.rendimento, m.criado_em, i.tipo, i.descricao AS item
    FROM estoque_mov m LEFT JOIN estoque_itens i ON i.id = m.item_id
    WHERE m.origem = 'troca' AND m.situacao IN ('ok', 'pendente')
      AND m.criado_em >= ($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'
      AND m.criado_em < (($1::date) + INTERVAL '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo'
    ORDER BY m.criado_em`, [ini]);

  // uso recente: maior contador de cada dia (é o total), últimos 8 dias
  const dias = await q(`SELECT printer_id, dia::text AS dia, MAX(contador) AS c FROM historico_diario
                        WHERE dia >= CURRENT_DATE - 7 AND contador IS NOT NULL GROUP BY printer_id, dia ORDER BY dia`);
  const porImp = {};
  for (const r of dias) (porImp[r.printer_id] ||= []).push(r);

  const dif = (a, b, k) => (a?.[k] != null && b?.[k] != null) ? Math.max(0, Number(b[k]) - Number(a[k])) : null;
  const linhas = imps.map(p => {
    const t = trocas.filter(x => x.printer_id === p.id);
    const serie = porImp[p.id] || [];
    let uso = null;
    if (serie.length >= 2) {
      const n = (new Date(serie.at(-1).dia) - new Date(serie[0].dia)) / 86400000;
      if (n >= 3) uso = { dias: n, paginas: Math.max(0, Number(serie.at(-1).c) - Number(serie[0].c)) };
      if (uso) uso.porDia = Math.round(uso.paginas / uso.dias);
    }
    return {
      ...p,
      paginas: { total: dif(p.ini, p.fim, 'total'), a4_pb: dif(p.ini, p.fim, 'a4_pb'), a4_cor: dif(p.ini, p.fim, 'a4_cor'),
                 a3_pb: dif(p.ini, p.fim, 'a3_pb'), a3_cor: dif(p.ini, p.fim, 'a3_cor') },
      trocas: { toner: t.filter(x => x.tipo === 'toner' || (!x.tipo && /toner/i.test(x.suprimento) && !/waste|res[ií]duo|recipiente/i.test(x.suprimento))).length, total: t.length, suspeitas: t.filter(x => x.suspeita).length },
      uso,
    };
  });

  // parada = online, 7 dias de dados e nenhuma página; sobrecarregada = mais que 2,5x a mediana do parque
  const usos = linhas.filter(l => l.uso && l.uso.dias >= 5).map(l => l.uso.porDia).sort((a, b) => a - b);
  const mediana = usos.length ? usos[Math.floor(usos.length / 2)] : null;
  for (const l of linhas) {
    l.situacao_uso = !l.uso || l.uso.dias < 5 || !l.ativo ? null
      : l.uso.paginas === 0 ? 'parada'
      : mediana && usos.length >= 4 && l.uso.porDia > mediana * 2.5 && l.uso.porDia >= 100 ? 'sobrecarregada'
      : mediana && usos.length >= 4 && l.uso.porDia < mediana * 0.15 ? 'pouco uso' : null;
  }

  json(res, 200, {
    mes, meses, mediana_dia: mediana, impressoras: linhas,
    suspeitas: trocas.filter(t => t.suspeita).map(t => ({ ...t, impressora: (imps.find(p => p.id === t.printer_id) || {}).apelido || (imps.find(p => p.id === t.printer_id) || {}).ip })),
  });
});
