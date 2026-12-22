// Tudo que o agente lê vem daqui. Mudou um OID? Muda aqui e faz deploy; o agente pega no próximo ciclo.
export const LIMITE_CRITICO = Number(process.env.LIMITE_CRITICO || 2);   // % toner -> alerta
export const LIMITE_BAIXO = Number(process.env.LIMITE_BAIXO || 10);      // % toner -> amarelo
export const INTERVALO_SEG = Number(process.env.INTERVALO_SEG || 300);   // 5 min
export const FALHAS_PARA_OFFLINE = Number(process.env.FALHAS_PARA_OFFLINE || 2); // ciclos seguidos

// OIDs lidos com GET (um único pedido por impressora)
export const OIDS = {
  nome:    '1.3.6.1.2.1.1.5.0',
  local:   '1.3.6.1.2.1.1.6.0',
  modelo:  '1.3.6.1.2.1.25.3.2.1.3.1',
  serial:  '1.3.6.1.4.1.253.8.53.3.2.1.3.1',   // Xerox
  serial2: '1.3.6.1.2.1.43.5.1.1.17.1',        // padrão (Printer-MIB)
  serial3: '1.3.6.1.4.1.253.8.53.3.2.1.2.1',    // Xerox (alguns modelos)
  // MAC da placa de rede (ifPhysAddress): a interface 1 costuma ser a rede, mas há modelos que usam 2 ou 3
  mac:     '1.3.6.1.2.1.2.2.1.6.1',
  mac2:    '1.3.6.1.2.1.2.2.1.6.2',
  mac3:    '1.3.6.1.2.1.2.2.1.6.3',
  status:  '1.3.6.1.2.1.25.3.5.1.1.1',         // hrPrinterStatus
  erros:   '1.3.6.1.2.1.25.3.5.1.2.1',         // hrPrinterDetectedErrorState
  uptime:  '1.3.6.1.2.1.1.3.0',
  // contadores (Xerox VersaLink / Versant)
  total:   '1.3.6.1.2.1.43.10.2.1.4.1.1',
  a4_pb:   '1.3.6.1.4.1.253.8.53.13.2.1.6.1.20.34',
  a4_cor:  '1.3.6.1.4.1.253.8.53.13.2.1.6.1.20.33',
  a3_pb:   '1.3.6.1.4.1.253.8.53.13.2.1.6.1.20.44',
  a3_cor:  '1.3.6.1.4.1.253.8.53.13.2.1.6.1.20.43',
  scans:   '1.3.6.1.4.1.253.8.53.13.2.1.6.10.20.11',
};

// Tabelas percorridas (walk). Suprimentos vêm da tabela padrão, então qualquer modelo funciona
// e a ordem das cores (que muda entre C400, C8170 e Versant) deixa de importar.
export const TABELAS = {
  suprimentos: '1.3.6.1.2.1.43.11.1.1',   // prtMarkerSuppliesTable
  avisos:      '1.3.6.1.2.1.43.18.1.1.8', // prtAlertDescription (mensagens do painel)
};

export function horarioDeAlerta(agora = new Date()) {
  // Dias úteis, 8h às 20h de Brasília (mesma regra do sistema antigo). Ajustável por env.
  const [ini, fim] = (process.env.ALERTA_HORARIO || '8-20').split('-').map(Number);
  const fds = process.env.ALERTA_FDS === '1';
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short', hour: 'numeric', hourCycle: 'h23' })
    .formatToParts(agora).reduce((o, x) => (o[x.type] = x.value, o), {});
  const h = Number(p.hour);
  const util = !['Sat', 'Sun'].includes(p.weekday);
  return (util || fds) && h >= ini && h < fim;
}
