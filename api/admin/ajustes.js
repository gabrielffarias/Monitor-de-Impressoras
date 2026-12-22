import { q } from '../../lib/db.js';
import { json, lerCorpo, rota } from '../../lib/http.js';
import { ehAdmin, chaveTV } from '../../lib/auth.js';
import { lerMonitoramento, validarMonitoramento, salvarMonitoramento, horasMes, tempoResolucaoLigado, gravarAjuste } from '../../lib/ajustes.js';
import { randomBytes } from 'node:crypto';

// GET: chave da TV + monitoramento · PUT {chave} ou {gerar:true} troca a chave · PUT {monitoramento:{...}} salva horário/intervalo
export default rota(async (req, res) => {
  if (!(await ehAdmin(req))) return json(res, 401, { erro: 'faça login' });
  const tudo = async () => { const m = await lerMonitoramento(); return { chave_tv: await chaveTV(), monitoramento: m, horas_mes: horasMes(m), tempo_resolucao: await tempoResolucaoLigado() }; };
  if (req.method === 'GET') return json(res, 200, await tudo());
  if (req.method === 'PUT') {
    const b = await lerCorpo(req);
    if (typeof b.tempo_resolucao === 'boolean') { await gravarAjuste('tempo_resolucao', b.tempo_resolucao ? '1' : '0'); return json(res, 200, await tudo()); }
    if (b.monitoramento) {
      let v; try { v = validarMonitoramento(b.monitoramento); } catch (e) { return json(res, 400, { erro: e.message }); }
      await salvarMonitoramento(v);
      return json(res, 200, await tudo());
    }
    const nova = b.gerar ? randomBytes(6).toString('base64url') : String(b.chave || '').trim();
    if (nova.length < 4) return json(res, 400, { erro: 'a chave precisa ter pelo menos 4 caracteres' });
    if (/\s/.test(nova)) return json(res, 400, { erro: 'a chave não pode ter espaços' });
    await q(`INSERT INTO ajustes (chave, valor) VALUES ('chave_tv', $1) ON CONFLICT (chave) DO UPDATE SET valor = $1`, [nova]);
    return json(res, 200, await tudo());
  }
  json(res, 405, { erro: 'método não suportado' });
});
