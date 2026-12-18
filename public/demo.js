// Dados de demonstração: impressoras, prédios e IPs inventados. Nada aqui vem de uma rede de verdade.
// O painel usa isto quando é aberto com ?demo (ou num endereço que tenha "demo" no nome).
(function () {
  const COR = [['Black Toner', 'preto'], ['Cyan Toner', 'ciano'], ['Magenta Toner', 'magenta'], ['Yellow Toner', 'amarelo']];
  const toner = (k, c, m, y) => [k, c, m, y].map((pct, i) => (pct === undefined ? null : { nome: COR[i][0], tipo: 'toner', cor: COR[i][1], pct, estado: null })).filter(Boolean);
  const cilindros = v => v.map((pct, i) => ({ nome: `Drum Cartridge (R${i + 1})`, tipo: 'cilindro', cor: null, pct, estado: null }));
  const pecas = (residuoLivre, fusor) => [
    { nome: 'Waste Toner Container', tipo: 'residuo', cor: null, pct: residuoLivre, estado: null },
    { nome: 'Fuser', tipo: 'fusor', cor: null, pct: fusor, estado: null },
    { nome: 'Transfer Belt Cleaner', tipo: 'transferencia', cor: null, pct: 74, estado: null },
  ];
  const cont = (pb, cor, a3 = 0) => ({ total: pb + cor + a3, a4_pb: pb, a4_cor: cor, a3_pb: a3, a3_cor: 0, scans: Math.round(pb / 3) });
  const NTP = '17-570-00 Network Time Protocol (NTP) server error. Device services are unaffected.';
  const DRUM = n => `09-59${n}-00 Drum Cartridge (R${n}) is near end of life. Do not replace until prompted.`;

  // [apelido, prédio, modelo, toner, cilindros, peças, contadores, avisos, erros, online]
  const BASE = [
    ['Térreo - Recepção', 'Bloco A', 'Xerox VersaLink C7025', toner(1, 64, 58, 71), cilindros([42, 40, 38, 45]), pecas(60, 70), cont(84210, 31820), [], ['Pouco toner']],
    ['2º andar - Financeiro', 'Bloco A', 'Xerox AltaLink C8130', toner(55, 62, 48, 70), cilindros([33, 31, 30, 36]), pecas(55, 64), cont(120450, 40110, 2210), ['Queued job needs resources.', 'Tray 2 is empty.'], []],
    ['3º andar - Jurídico', 'Bloco B', 'Xerox VersaLink C7025', toner(71, 44, 52, 39), cilindros([61, 58, 60, 55]), pecas(80, 82), cont(45300, 12040), ['Front door is open.'], ['Porta aberta']],
    ['1º andar - RH', 'Bloco A', 'Xerox VersaLink B405', toner(7), [], [{ nome: 'Drum Cartridge', tipo: 'cilindro', cor: null, pct: 22, estado: null }], cont(98760, 0), [], ['Pouco toner']],
    ['Térreo - Expedição', 'Bloco C', 'Xerox AltaLink C8130', toner(66, 71, 69, 58), cilindros([12, 70, 68, 66]), pecas(8, 40), cont(150200, 61800, 5400), ['Waste Toner Container is nearly full.'], []],
    ['4º andar - Diretoria', 'Bloco B', 'Xerox VersaLink C8170', toner(88, 91, 85, 90), cilindros([95, 94, 96, 93]), pecas(97, 99), cont(8120, 4300, 300), [NTP], []],
    ['2º andar - Compras', 'Bloco B', 'Xerox VersaLink C7025', toner(39, 9, 47, 52), cilindros([0, 0, 0, 39]), pecas(70, 61), cont(61200, 22900), [DRUM(1), DRUM(2), DRUM(3), 'Tray 3 is low on paper.'], ['Pouco toner', 'Precisa de serviço']],
    ['Térreo - Atendimento', 'Bloco C', 'Xerox VersaLink B405', toner(52), [], [{ nome: 'Drum Cartridge', tipo: 'cilindro', cor: null, pct: 64, estado: null }], cont(73400, 0), [], []],
    ['3º andar - TI', 'Bloco C', 'Xerox VersaLink C8170', toner(61, 57, 63, 60), cilindros([70, 68, 71, 66]), pecas(74, 77), cont(30120, 15880, 1200), [NTP], []],
    ['1º andar - Contabilidade', 'Bloco A', 'Xerox AltaLink C8130', toner(23, 35, 30, 41), cilindros([48, 45, 47, 44]), pecas(51, 58), cont(110340, 25600, 900), [], []],
    ['5º andar - Reuniões', 'Bloco B', 'Xerox VersaLink C7025', toner(80, 76, 82, 79), cilindros([84, 85, 83, 86]), pecas(90, 88), cont(12340, 6100), ['Tray 2 is empty.'], ['Bandeja vazia']],
    ['2º andar - Marketing', 'Bloco C', 'Xerox VersaLink C8170', toner(47, 29, 33, 26), cilindros([52, 50, 55, 49]), pecas(66, 70), cont(40210, 52880, 3400), [], []],
    ['Térreo - Almoxarifado', 'Bloco C', 'Xerox VersaLink B405', toner(18), [], [{ nome: 'Drum Cartridge', tipo: 'cilindro', cor: null, pct: 9, estado: null }], cont(66780, 0), [], []],
    ['4º andar - Projetos', 'Bloco A', 'Xerox AltaLink C8130', toner(58, 61, 64, 55), cilindros([40, 42, 38, 41]), pecas(49, 52), cont(88100, 39900, 6100), [], []],
    ['1º andar - Arquivo', 'Bloco B', 'Xerox VersaLink C7025', null, null, null, null, [], [], false],
    ['3º andar - Auditoria', 'Bloco A', 'Xerox VersaLink B405', null, null, null, null, [], [], false],
  ];

  const inicio = Date.now();
  window.estadoDemo = function () {
    const agora = new Date();
    // o toner vai baixando devagar enquanto a demo fica aberta, para o painel parecer vivo
    const gasto = (Date.now() - inicio) / 60000 * 0.2;
    const impressoras = BASE.map(([apelido, setor, modelo, t, cil, pc, contadores, avisos, erros, online = true], i) => {
      const p = { id: i + 1, ip: `192.168.10.${21 + i}`, apelido, setor, patrimonio: `PAT-${1040 + i}`, falhas: online ? 0 : 3, previsao: {} };
      if (!online) return { ...p, online: false, dados: null, atualizado_em: agora.toISOString(), visto_online_em: new Date(Date.now() - (2 + i) * 3600e3).toISOString() };
      const sup = [...t, ...cil, ...pc].map(s => (s.tipo === 'toner' && s.pct > 3 ? { ...s, pct: Math.max(3, Math.round(s.pct - gasto)) } : { ...s }));
      for (const s of sup) if (s.tipo === 'toner' && s.pct > 3 && s.pct < 60) p.previsao[s.nome] = { dias: Math.max(1, Math.round(s.pct / 1.6)), porDia: 1.6 };
      return {
        ...p, online: true, atualizado_em: agora.toISOString(), visto_online_em: agora.toISOString(),
        dados: { nome: `XRX${(9000 + i * 37).toString(16).toUpperCase()}`, modelo, serial: `DEMO${String(500 + i * 13).padStart(5, '0')}`, local: setor, status: 'online', erros, avisos, suprimentos: sup, contadores,
          desde: Object.fromEntries([...erros, ...avisos].map((m, k) => [m, new Date(inicio - (12 + i * 23 + k * 7) * 60000).toISOString()])) },
      };
    });
    return {
      agora: agora.toISOString(), limites: { critico: 2, baixo: 10 }, intervalo_seg: 120, janela: null,
      agente: { visto_em: new Date(Date.now() - 40e3).toISOString(), versao: 'demo', host: 'demo', ciclo_ms: 2100 },
      impressoras,
    };
  };
})();
