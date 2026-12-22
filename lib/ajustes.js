// Ajustes editáveis no admin: intervalo de leitura e horário de monitoramento.
// O horário existe por causa do banco gratuito (Neon: 100 CU-horas/mês ≈ 400 h ligado).
// Fora do horário o agente não lê e a TV não consulta, então o banco "dorme".
import { q } from './db.js';

export const PADRAO = { intervalo_seg: 120, dias: [1, 2, 3, 4, 5], ini: 7, fim: 19 };

export async function lerMonitoramento() {
  const [r] = await q(`SELECT valor FROM ajustes WHERE chave = 'monitoramento'`);
  let v = {};
  try { v = r?.valor ? JSON.parse(r.valor) : {}; } catch {}
  return { ...PADRAO, ...v };
}

export function validarMonitoramento(b) {
  const intervalo_seg = Number(b.intervalo_seg);
  const ini = Number(b.ini), fim = Number(b.fim);
  const dias = [...new Set((b.dias || []).map(Number))].filter(d => d >= 0 && d <= 6).sort();
  if (![60, 120, 180, 300, 600].includes(intervalo_seg)) throw new Error('intervalo inválido');
  if (!(ini >= 0 && ini <= 23 && fim >= 1 && fim <= 24 && fim > ini)) throw new Error('horário inválido: o fim precisa ser depois do início');
  if (!dias.length) throw new Error('escolha pelo menos um dia');
  return { intervalo_seg, dias, ini, fim };
}

export async function salvarMonitoramento(v) {
  await q(`INSERT INTO ajustes (chave, valor) VALUES ('monitoramento', $1) ON CONFLICT (chave) DO UPDATE SET valor = $1`, [JSON.stringify(v)]);
}

// Ajustes simples (liga/desliga e marcadores), guardados como texto
export async function lerAjuste(chave, padrao = null) {
  const [r] = await q(`SELECT valor FROM ajustes WHERE chave = $1`, [chave]);
  return r ? r.valor : padrao;
}
export async function gravarAjuste(chave, valor) {
  await q(`INSERT INTO ajustes (chave, valor) VALUES ($1, $2) ON CONFLICT (chave) DO UPDATE SET valor = $2`, [chave, String(valor)]);
}
// Tempo de resolução: desligado por padrão (onde o cliente tem sistema próprio de chamados não faz sentido)
export const tempoResolucaoLigado = async () => (await lerAjuste('tempo_resolucao', '0')) === '1';

// Horas estimadas de banco ligado por mês (para mostrar no admin)
export function horasMes(v) { return Math.round((v.fim - v.ini) * v.dias.length * 4.35); }
