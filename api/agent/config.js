import { q } from '../../lib/db.js';
import { json, ehAgente, rota } from '../../lib/http.js';
import { OIDS, TABELAS } from '../../lib/config.js';
import { lerMonitoramento } from '../../lib/ajustes.js';

// O agente chama isto no início de cada ciclo: quais impressoras ler, como e quando
export default rota(async (req, res) => {
  if (!ehAgente(req)) return json(res, 401, { erro: 'token do agente inválido' });
  const impressoras = await q('SELECT id, ip FROM printers WHERE ativo ORDER BY id');
  const m = await lerMonitoramento();
  json(res, 200, {
    intervalo_seg: m.intervalo_seg,
    janela: { dias: m.dias, ini: m.ini, fim: m.fim, utc_offset: -3 },
    oids: OIDS, tabelas: TABELAS, impressoras,
  });
});
