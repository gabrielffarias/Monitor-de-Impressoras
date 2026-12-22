// Transforma a leitura bruta do agente em algo pronto para o painel.
const TIPOS = { 3: 'toner', 21: 'toner', 5: 'toner', 6: 'toner', 4: 'residuo', 8: 'residuo', 9: 'cilindro', 10: 'revelador', 15: 'fusor', 18: 'limpeza', 20: 'transferencia' };

export function corDe(descr = '') {
  const d = descr.toLowerCase();
  if (/(black|preto|negro|\bbk\b|\(k\))/.test(d)) return 'preto';
  if (/(cyan|ciano|\(c\))/.test(d)) return 'ciano';
  if (/magenta|\(m\)/.test(d)) return 'magenta';
  if (/(yellow|amarelo|\(y\))/.test(d)) return 'amarelo';
  return null;
}

function tipoDe(s) {
  const t = TIPOS[Number(s.tipo)];
  if (t) return t;
  const d = (s.descr || '').toLowerCase();
  if (/toner|cartucho/.test(d)) return 'toner';
  if (/drum|cilindro|imagem|imaging/.test(d)) return 'cilindro';
  if (/waste|res[ií]duo/.test(d)) return 'residuo';
  if (/fus/.test(d)) return 'fusor';
  return 'outro';
}

// Bits de hrPrinterDetectedErrorState (RFC 2790/3805)
const BITS_ERRO = [
  'Pouco papel', 'Sem papel', 'Pouco toner', 'Sem toner', 'Porta aberta', 'Papel atolado',
  'Offline', 'Precisa de serviço', 'Bandeja ausente', 'Bandeja de saída ausente',
  'Suprimento ausente', 'Saída quase cheia', 'Saída cheia', 'Bandeja vazia', 'Manutenção vencida',
];
export function decodeErros(hex) {
  if (!hex) return [];
  const t = String(hex);
  // o agente manda binário como "hex:0400"; se a impressora mandou como texto, usa os bytes do texto
  const bytes = t.startsWith('hex:') ? Buffer.from(t.slice(4), 'hex') : Buffer.from(t, 'latin1');
  const out = [];
  for (let i = 0; i < BITS_ERRO.length; i++) {
    const b = bytes[i >> 3];
    if (b !== undefined && (b & (0x80 >> (i % 8)))) out.push(BITS_ERRO[i]);
  }
  return out;
}

const STATUS = { 1: 'outro', 2: 'desconhecido', 3: 'pronta', 4: 'imprimindo', 5: 'aquecendo' };

const num = v => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));

export function normalizar(bruto = {}) {
  const v = bruto.valores || {};
  const suprimentos = (bruto.suprimentos || []).map(s => {
    const max = num(s.max), nivel = num(s.nivel);
    let pct = null;
    if (nivel !== null && max !== null && max > 0 && nivel >= 0) pct = Math.max(0, Math.min(100, Math.round((nivel / max) * 1000) / 10));
    const tipo = tipoDe(s);
    return {
      nome: (s.descr || `Suprimento ${s.idx}`).trim(),
      tipo,
      cor: tipo === 'toner' || tipo === 'cilindro' || tipo === 'revelador' ? corDe(s.descr) : null,
      pct,
      // nível -3 = "tem algum, mas a impressora não diz quanto"
      estado: pct !== null ? null : nivel === -3 ? 'ok' : 'desconhecido',
    };
  });
  // Toner primeiro, na ordem K C M Y
  const ordemCor = { preto: 0, ciano: 1, magenta: 2, amarelo: 3 };
  const ordemTipo = { toner: 0, cilindro: 1, revelador: 2, fusor: 3, transferencia: 4, residuo: 5, limpeza: 6, outro: 7 };
  suprimentos.sort((a, b) => (ordemTipo[a.tipo] - ordemTipo[b.tipo]) || ((ordemCor[a.cor] ?? 9) - (ordemCor[b.cor] ?? 9)));

  const serial = [v.serial, v.serial2, v.serial3].find(x => x && String(x).trim() && !/nosuch|^hex:/i.test(x));
  const mac = [v.mac, v.mac2, v.mac3].map(macDe).find(Boolean) || null;
  const avisos = [...new Set((bruto.avisos || []).map(a => String(a).trim()).filter(Boolean))].slice(0, 6);

  return {
    nome: v.nome || null,
    local: v.local || null,
    modelo: v.modelo || null,
    serial: serial ? String(serial).trim() : null,
    mac,
    status: STATUS[num(v.status)] || null,
    erros: decodeErros(v.erros),
    avisos,
    suprimentos,
    contadores: {
      total: num(v.total), a4_pb: num(v.a4_pb), a4_cor: num(v.a4_cor),
      a3_pb: num(v.a3_pb), a3_cor: num(v.a3_cor), scans: num(v.scans),
    },
  };
}

// MAC vem em bytes (o agente manda "hex:9c934e..."), às vezes já como texto. Ignora zerado e o de broadcast.
export function macDe(x) {
  if (!x) return null;
  let h = String(x).trim();
  h = h.startsWith('hex:') ? h.slice(4) : /^([0-9a-f]{2}[:\-. ]?){5}[0-9a-f]{2}$/i.test(h) ? h.replace(/[^0-9a-f]/gi, '') : '';
  if (!/^[0-9a-f]{12}$/i.test(h) || /^(0{12}|f{12})$/i.test(h)) return null;
  return h.toUpperCase().match(/../g).join(':');
}
