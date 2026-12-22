import { q } from '../../lib/db.js';
import { json, ehAgente, lerCorpo, rota } from '../../lib/http.js';
import { normalizar } from '../../lib/normaliza.js';
import { LIMITE_CRITICO, LIMITE_BAIXO, FALHAS_PARA_OFFLINE, horarioDeAlerta } from '../../lib/config.js';
import { enviarTelegram, esc } from '../../lib/telegram.js';
import { enviarPush } from '../../lib/push.js';
import { resumoMensal } from '../../lib/relatorios.js';
import { lerAjuste, gravarAjuste, tempoResolucaoLigado } from '../../lib/ajustes.js';
import { detectarTrocas, registrarTroca, acharItem, saldoDe, nomeCurtoModelo } from '../../lib/estoque.js';
import { contadorPara, gravarDiario, gravarEventos, limpezaOcasional } from '../../lib/historico.js';

// Mensagens que só informam (modo de espera etc.) não viram evento
const SO_INFO = /sleep mode|energy sav|power sav|no action is required|no user intervention|modo de (espera|repouso|economia)|economia de energia|nenhuma a[cç][aã]o/i;
// Rotina e coisas que não são com a gente (papel, bandeja, horário NTP, cilindro, aviso genérico de serviço)
const ROTINA = /pouco toner|sem toner|pouco papel|sem papel|bandeja|tray|paper|papel|sa[ií]da (quase )?cheia|precisa de servi[cç]o|toner (is )?low|low toner|toner baixo|near(ing)? end of life|network time|\bntp\b|drum|cilindro|imaging unit|iu kit/i;
// Peças que param a máquina: avisa com 10% e rearma depois da troca (acima de 30%)
// Trabalho preso na fila esperando recurso (papel/bandeja): trava a impressora, avisa na hora
const FILA = /queued job needs resources|job (requires|needs) resources|resources? (are )?(required|needed)|job held|recurso necess/i;
const PECA_ALERTA = 10, PECA_REARMA = 30;
// (cilindro fica de fora: zerado ele continua imprimindo)
const ehPeca = s => !/drum|imaging|iu kit|cilindro/i.test(s.nome || '') && s.tipo !== 'cilindro' &&
  (['fusor', 'transferencia', 'residuo', 'revelador', 'limpeza'].includes(s.tipo) || /kit|maintenance|manuten/i.test(s.nome || ''));
const nomePeca = n => String(n || '').replace(/,?\s*PN\s+\S+/i, '').trim();
// nomes em português para a notificação do celular (o painel tem a tradução completa)
const PECA_PT = [[/waste/i, 'Recipiente de resíduo'], [/fuser/i, 'Fusor'], [/transfer belt cleaner/i, 'Limpador da correia'], [/transfer roll/i, 'Rolo de transferência'],
  [/transfer belt/i, 'Correia de transferência'], [/maintenance kit/i, 'Kit de manutenção'], [/feed roll/i, 'Rolos de alimentação'], [/developer/i, 'Revelador'], [/filter/i, 'Filtro']];
const pecaPT = n => (PECA_PT.find(([re]) => re.test(n || '')) || [null, nomePeca(n)])[1];
const TONER_PT = { preto: 'Toner preto', ciano: 'Toner ciano', magenta: 'Toner magenta', amarelo: 'Toner amarelo' };
const ondeFica = (p, d) => [p.setor || d?.local, p.ip].filter(Boolean).join(' · ');
const problemas = d => new Set([...(d?.erros || []), ...(d?.avisos || [])].filter(x => !SO_INFO.test(x) && (/jam|atolad/i.test(x) || !ROTINA.test(x))));

// O agente manda aqui o resultado do ciclo (todas as impressoras de uma vez).
export default rota(async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { erro: 'use POST' });
  if (!ehAgente(req)) return json(res, 401, { erro: 'token do agente inválido' });
  const corpo = await lerCorpo(req);
  const resultados = Array.isArray(corpo.resultados) ? corpo.resultados : [];

  await q(`INSERT INTO agente (id, visto_em, versao, host, ciclo_ms) VALUES (1, NOW(), $1, $2, $3)
           ON CONFLICT (id) DO UPDATE SET visto_em = NOW(), versao = $1, host = $2, ciclo_ms = $3`,
    [String(corpo.versao || ''), String(corpo.host || ''), Number(corpo.ciclo_ms) || null]);

  const ativas = new Map((await q('SELECT id, ip, apelido, setor, modelo_id FROM printers WHERE ativo')).map(p => [p.id, p]));
  // modelos: cadastra sozinho os que a impressora informa e ainda não existem
  let modelos = new Map((await q('SELECT id, snmp FROM modelos WHERE snmp IS NOT NULL')).map(m => [m.snmp, m.id]));
  const novosModelos = [...new Set(resultados.filter(r => r.online && r.valores?.modelo).map(r => String(r.valores.modelo)))].filter(m => m.trim() && !modelos.has(m));
  if (novosModelos.length) {
    await q(`INSERT INTO modelos (nome, snmp) SELECT x.nome, x.snmp FROM jsonb_to_recordset($1::jsonb) AS x(nome text, snmp text) ON CONFLICT (snmp) DO NOTHING`,
      [JSON.stringify(novosModelos.map(s => ({ nome: nomeCurtoModelo(s), snmp: s })))]);
    modelos = new Map((await q('SELECT id, snmp FROM modelos WHERE snmp IS NOT NULL')).map(m => [m.snmp, m.id]));
  }
  const abertos = new Set((await q('SELECT printer_id, chave FROM alertas')).map(a => `${a.printer_id}|${a.chave}`));
  const leit = await q('SELECT printer_id, dados, online, falhas FROM leituras');
  const antes = new Map(leit.filter(r => r.dados).map(r => [r.printer_id, r.dados]));
  const estadoAntes = new Map(leit.map(r => [r.printer_id, r]));
  const diario = [], eventos = [];
  const podeAvisar = horarioDeAlerta();
  const novos = [], voltaram = [], trocas = [], estoqueBaixo = new Map(), contadores = [], resolvidos = [];

  for (const r of resultados) {
    const p = ativas.get(Number(r.id));
    if (!p) continue; // removida no painel enquanto o agente lia
    if (r.online) {
      const d = normalizar(r);
      // quando cada erro/aviso apareceu: guarda o primeiro horário enquanto a mensagem continuar na impressora
      const desdeAntes = antes.get(p.id)?.desde || {}, agoraIso = new Date().toISOString();
      d.desde = Object.fromEntries([...(d.erros || []), ...(d.avisos || [])].map(m => [m, desdeAntes[m] || agoraIso]));
      // problema que sumiu: guarda quanto tempo ficou (tempo de resolução)
      for (const [m, ini] of Object.entries(desdeAntes)) if (!(m in d.desde) && !SO_INFO.test(m) && (/jam|atolad/i.test(m) || !ROTINA.test(m)))
        resolvidos.push({ printer_id: p.id, mensagem: m, inicio: ini, fim: agoraIso, minutos: Math.max(0, Math.round((Date.parse(agoraIso) - Date.parse(ini)) / 60000)) });
      // serial diferente no mesmo IP = trocaram a máquina
      const serialAntes = antes.get(p.id)?.serial;
      if (serialAntes && d.serial && serialAntes !== d.serial)
        eventos.push({ printer_id: p.id, tipo: 'substituida', texto: `Impressora substituída: serial ${serialAntes} → ${d.serial}${d.modelo ? ' (' + d.modelo + ')' : ''}`, usuario: 'agente' });
      const nome = p.apelido || d.nome || p.ip;
      p.modelo_id = p.modelo_id || modelos.get(d.modelo) || null; // escolhido no admin ou o que a impressora informa

      // Troca de suprimento (estava baixo e subiu): baixa automática no estoque
      for (const t of detectarTrocas(antes.get(p.id), d)) {
        const b = await registrarTroca(p, d, t, contadorPara(t, d));
        eventos.push({ printer_id: p.id, tipo: t.suspeita ? 'suspeita' : 'troca', texto: `${t.suspeita ? 'Trocado antes da hora · ' : ''}${t.nome}: ${Math.round(t.de)}% → ${Math.round(t.para)}%` +
          (b.rendimento ? ` · rendeu ${b.rendimento.toLocaleString('pt-BR')} págs` : '') + (b.item ? ` · baixa em ${b.item.descricao}` : ' · sem item no estoque'), usuario: 'agente' });
        trocas.push(`${t.suspeita ? '🟠' : '🔄'} <b>${esc(nome)}</b>: trocou ${esc(t.nome)}${t.suspeita ? ` <b>ainda com ${Math.round(t.de)}%</b>` : ''} (${Math.round(t.de)}% → ${Math.round(t.para)}%)` +
          (b.rendimento ? `, rendeu ${b.rendimento.toLocaleString('pt-BR')} págs` : '') +
          (b.item ? ` · baixa em <b>${esc(b.item.descricao)}</b>, saldo ${b.saldo}` : ' · <i>sem item no estoque, ver pendências</i>'));
        if (b.item && b.saldo <= b.item.minimo) estoqueBaixo.set(b.item.id, `📦 <b>${esc(b.item.descricao)}</b>: saldo ${b.saldo} (mínimo ${b.item.minimo})`);
        // trocou: rearma o alerta de toner crítico desse suprimento
        for (const ch of [`toner:${t.nome}`, `peca:${t.nome}`]) if (abertos.has(`${p.id}|${ch}`)) await q('DELETE FROM alertas WHERE printer_id = $1 AND chave = $2', [p.id, ch]);
      }

      // histórico do dia (para previsão) e eventos novos (erro que apareceu, voltou a responder)
      for (const s of d.suprimentos) if (s.pct !== null) diario.push({ printer_id: p.id, suprimento: s.nome, pct: s.pct, contador: contadorPara(s, d) });
      const velhos = problemas(antes.get(p.id));
      for (const x of problemas(d)) if (!velhos.has(x)) eventos.push({ printer_id: p.id, tipo: 'erro', texto: x, usuario: 'agente' });
      const ea = estadoAntes.get(p.id);
      if (ea && !ea.online && ea.falhas >= FALHAS_PARA_OFFLINE) eventos.push({ printer_id: p.id, tipo: 'voltou', texto: 'Voltou a responder', usuario: 'agente' });

      await q(`INSERT INTO leituras (printer_id, online, dados, falhas, atualizado_em, visto_online_em)
               VALUES ($1, TRUE, $2, 0, NOW(), NOW())
               ON CONFLICT (printer_id) DO UPDATE SET online = TRUE, dados = $2, falhas = 0, atualizado_em = NOW(), visto_online_em = NOW()`,
        [p.id, JSON.stringify(d)]);

      // Toner crítico: avisa uma vez; rearma quando passar do limite baixo (foi trocado)
      for (const s of d.suprimentos.filter(s => s.tipo === 'toner' && s.pct !== null)) {
        const chave = `toner:${s.nome}`, k = `${p.id}|${chave}`;
        if (s.pct <= LIMITE_CRITICO && !abertos.has(k) && podeAvisar) {
          const item = await acharItem(d.modelo, s, p.modelo_id);
          const est = item ? ` · estoque: ${await saldoDe(item.id)}` : '';
          novos.push([p.id, chave, `🔴 <b>${esc(nome)}</b>${p.setor || d.local ? ' · ' + esc(p.setor || d.local) : ''}\n    ${esc(s.nome)}: <b>${s.pct}%</b>  (IP ${esc(p.ip)})${est}`,
            { titulo: `🔴 Toner crítico · ${nome}`, texto: `${TONER_PT[s.cor] || s.nome}: ${s.pct}% · ${ondeFica(p, d)}${est}` }]);
        } else if (s.pct > LIMITE_BAIXO && abertos.has(k)) {
          await q('DELETE FROM alertas WHERE printer_id = $1 AND chave = $2', [p.id, chave]);
        }
      }
      // Peças (cilindro, fusor, kit, resíduo...)
      for (const s of d.suprimentos.filter(s => ehPeca(s) && s.pct !== null)) {
        const chave = `peca:${s.nome}`, k = `${p.id}|${chave}`;
        if (s.pct <= PECA_ALERTA && !abertos.has(k) && podeAvisar) {
          const item = await acharItem(d.modelo, s, p.modelo_id);
          const est = item ? ` · estoque: ${await saldoDe(item.id)}` : '';
          const txt = s.tipo === 'residuo' ? `quase cheio (${s.pct}% livre)` : `<b>${s.pct}%</b>`;
          novos.push([p.id, chave, `🟡 <b>${esc(nome)}</b>${p.setor || d.local ? ' · ' + esc(p.setor || d.local) : ''}\n    ${esc(nomePeca(s.nome))}: ${txt}  (IP ${esc(p.ip)})${est}`,
            { titulo: `🟡 ${pecaPT(s.nome)} ${s.tipo === 'residuo' ? 'quase cheio' : 'acabando'} · ${nome}`, texto: `${s.tipo === 'residuo' ? `${100 - s.pct}% cheio` : `${s.pct}%`} · ${ondeFica(p, d)}${est}` }]);
        } else if (s.pct > PECA_REARMA && abertos.has(k)) {
          await q('DELETE FROM alertas WHERE printer_id = $1 AND chave = $2', [p.id, chave]);
        }
      }
      // Fila travada: avisa uma vez e rearma quando a mensagem some
      const fila = (d.avisos || []).find(a => FILA.test(a));
      if (fila && !abertos.has(`${p.id}|fila`) && podeAvisar) {
        novos.push([p.id, 'fila', `🔴 <b>${esc(nome)}</b>${p.setor || d.local ? ' · ' + esc(p.setor || d.local) : ''}\n    <b>Fila travada</b>: trabalho esperando recurso (papel ou bandeja). Não imprime até resolver.  (IP ${esc(p.ip)})`,
          { titulo: `🔴 Fila travada · ${nome}`, texto: `Trabalho esperando papel ou bandeja: não imprime até resolver. ${ondeFica(p, d)}` }]);
      } else if (!fila && abertos.has(`${p.id}|fila`)) {
        await q(`DELETE FROM alertas WHERE printer_id = $1 AND chave = 'fila'`, [p.id]);
      }
      if (d.contadores?.total != null) contadores.push({ printer_id: p.id, c: d.contadores });
      if (abertos.has(`${p.id}|offline`)) {
        await q(`DELETE FROM alertas WHERE printer_id = $1 AND chave = 'offline'`, [p.id]);
        voltaram.push(`🟢 <b>${esc(nome)}</b> voltou (IP ${esc(p.ip)})`);
      }
    } else {
      const [l] = await q(`INSERT INTO leituras (printer_id, online, falhas, atualizado_em)
               VALUES ($1, FALSE, 1, NOW())
               ON CONFLICT (printer_id) DO UPDATE SET online = FALSE, falhas = leituras.falhas + 1, atualizado_em = NOW()
               RETURNING falhas, dados`, [p.id]);
      const nome = p.apelido || l?.dados?.nome || p.ip;
      if (l.falhas === FALHAS_PARA_OFFLINE) eventos.push({ printer_id: p.id, tipo: 'offline', texto: 'Parou de responder', usuario: 'agente' });
      if (l.falhas >= FALHAS_PARA_OFFLINE && !abertos.has(`${p.id}|offline`) && podeAvisar) {
        novos.push([p.id, 'offline', `⚫ <b>${esc(nome)}</b> sem resposta${p.setor ? ' · ' + esc(p.setor) : ''} (IP ${esc(p.ip)})`,
          { titulo: `⚫ Sem comunicação · ${nome}`, texto: ondeFica(p, l?.dados) }]);
      }
    }
  }

  await gravarDiario(diario);
  // fechamento do mês: guarda a 1ª leitura do mês e atualiza a última
  if (contadores.length) await q(`INSERT INTO contadores_mes (printer_id, mes, ini, ini_em, fim, fim_em)
      SELECT x.printer_id, date_trunc('month', NOW() AT TIME ZONE 'America/Sao_Paulo')::date, x.c, NOW(), x.c, NOW()
      FROM jsonb_to_recordset($1::jsonb) AS x(printer_id int, c jsonb)
      ON CONFLICT (printer_id, mes) DO UPDATE SET fim = EXCLUDED.fim, fim_em = NOW()`, [JSON.stringify(contadores)]);
  await gravarEventos(eventos);
  if (resolvidos.length) await q(`INSERT INTO resolucoes (printer_id, mensagem, inicio, fim, minutos)
      SELECT x.printer_id, x.mensagem, x.inicio, x.fim, x.minutos FROM jsonb_to_recordset($1::jsonb) AS x(printer_id int, mensagem text, inicio timestamptz, fim timestamptz, minutos int)`, [JSON.stringify(resolvidos)]);
  await limpezaOcasional();

  const partes = [];
  if (novos.length) partes.push(`⚠️ <b>Atenção nas impressoras</b>\n\n${novos.map(n => n[2]).join('\n')}`);
  if (voltaram.length) partes.push(voltaram.join('\n'));
  if (trocas.length) partes.push(trocas.join('\n'));
  if (estoqueBaixo.size) partes.push(`<b>Estoque baixo</b>\n${[...estoqueBaixo.values()].join('\n')}`);
  if (partes.length) {
    const tg = await enviarTelegram(partes.join('\n\n'));
    // Celular: uma notificação por alerta (ou um resumo, se vierem muitos de uma vez)
    let cel = 0;
    if (novos.length > 4) cel = await enviarPush(`⚠️ ${novos.length} alertas nas impressoras`, novos.slice(0, 6).map(n => n[3].titulo.replace(/^\S+\s/, '')).join(' · '), { tag: 'resumo' });
    else for (const n of novos) cel += await enviarPush(n[3].titulo, n[3].texto, { tag: `${n[0]}-${n[1]}`, impressora: n[0] });
    // Só marca como avisado se chegou em algum lugar (Telegram ou celular); senão tenta de novo no próximo ciclo
    if (tg || cel) for (const [pid, chave] of novos) await q('INSERT INTO alertas (printer_id, chave) VALUES ($1, $2) ON CONFLICT DO NOTHING', [pid, chave]);
  }
  // Resumo interno do mês que passou: vai no primeiro ciclo do mês novo (dentro do horário de alertas)
  if (podeAvisar) {
    const [{ atual, anterior }] = await q(`SELECT to_char(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS atual,
                                                  to_char((NOW() AT TIME ZONE 'America/Sao_Paulo') - INTERVAL '1 month', 'YYYY-MM') AS anterior`);
    if ((await lerAjuste('resumo_mes')) !== atual) {
      await gravarAjuste('resumo_mes', atual);   // marca antes de mandar: nunca sai duas vezes
      try {
        const r = await resumoMensal(anterior, await tempoResolucaoLigado());
        if (r) { await enviarTelegram(r.html); await enviarPush(r.titulo, r.texto, { tag: 'resumo-' + anterior }); }
      } catch (e) { console.error('resumo do mês:', e.message); }
    }
  }
  json(res, 200, { ok: true, recebidas: resultados.length, alertas: novos.length, trocas: trocas.length });
});
