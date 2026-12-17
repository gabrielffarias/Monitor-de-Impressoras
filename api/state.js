import { q } from '../lib/db.js';
import { json, rota } from '../lib/http.js';
import { podeVer } from '../lib/auth.js';
import { LIMITE_CRITICO, LIMITE_BAIXO } from '../lib/config.js';
import { lerMonitoramento } from '../lib/ajustes.js';
import { previsoes } from '../lib/historico.js';

// O que o painel da TV mostra
export default rota(async (req, res) => {
  if (!(await podeVer(req))) return json(res, 401, { erro: 'chave inválida' });
  const impressoras = await q(`
    SELECT p.id, p.ip, p.apelido, p.setor, p.patrimonio, l.online, l.dados, l.falhas, l.atualizado_em, l.visto_online_em
    FROM printers p LEFT JOIN leituras l ON l.printer_id = p.id
    WHERE p.ativo ORDER BY p.id`);
  const [agente] = await q('SELECT visto_em, versao, host, ciclo_ms FROM agente WHERE id = 1');
  const m = await lerMonitoramento();
  const prev = await previsoes(impressoras.filter(p => p.dados));
  for (const p of impressoras) p.previsao = prev[p.id] || {};
  json(res, 200, {
    agora: new Date().toISOString(),
    limites: { critico: LIMITE_CRITICO, baixo: LIMITE_BAIXO },
    intervalo_seg: m.intervalo_seg,
    janela: { dias: m.dias, ini: m.ini, fim: m.fim },
    agente: agente || null,
    impressoras,
  });
});
