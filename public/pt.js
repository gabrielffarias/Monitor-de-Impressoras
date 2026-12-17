// Tradução para português do que a impressora manda em inglês (nomes de peças e mensagens de alerta).
// Usado no painel da TV e na ficha. Os nomes originais continuam guardados no banco.
(function () {
  const NOMES = [
    [/black toner( cartridge)?/i, 'Toner preto'], [/cyan toner( cartridge)?/i, 'Toner ciano'],
    [/magenta toner( cartridge)?/i, 'Toner magenta'], [/yellow toner( cartridge)?/i, 'Toner amarelo'],
    [/drum cartridge kit/i, 'Kit de cilindro'], [/drum cartridge/i, 'Cilindro'], [/\bdrum\b/i, 'Cilindro'],
    [/black iu kit/i, 'Unidade de imagem preta'], [/colou?r iu kit/i, 'Unidade de imagem colorida'],
    [/black imaging unit/i, 'Unidade de imagem preta'], [/imaging unit/i, 'Unidade de imagem'],
    [/waste toner (container|cartridge|bottle)|waste (container|cartridge)/i, 'Recipiente de resíduo'],
    [/transfer belt cleaner/i, 'Limpador da correia de transferência'],
    [/second bias transfer roll(er)?/i, 'Rolo de transferência secundária'],
    [/bias transfer roll(er)?/i, 'Rolo de transferência'], [/transfer belt/i, 'Correia de transferência'],
    [/transfer roll(er)?/i, 'Rolo de transferência'], [/fuser( module| unit| assembly| cartridge)?/i, 'Fusor'],
    [/fan filter/i, 'Filtro do ventilador'], [/ozone filter/i, 'Filtro de ozônio'],
    [/maintenance kit/i, 'Kit de manutenção'], [/feed roll(er)?s?( kit)?/i, 'Rolos de alimentação'],
    [/staple cartridge|staples/i, 'Grampos'], [/cleaning (unit|cartridge)/i, 'Unidade de limpeza'],
    [/developer/i, 'Revelador'], [/toner cartridge/i, 'Cartucho de toner'],
  ];
  function nome(n) {
    let s = String(n || '').replace(/,?\s*PN\s+\S+/i, '').trim();
    for (const [re, pt] of NOMES) if (re.test(s)) { s = s.replace(re, pt); break; }
    return s.replace(/\s+/g, ' ').trim();
  }

  // Trabalho travado na fila esperando recurso (papel, bandeja...): a impressora para de imprimir. É crítico.
  const FILA = /queued job needs resources|job (requires|needs) resources|resources? (are )?(required|needed)|job held|recurso necess|fila (travada|parada)/i;
  const filaTravada = m => FILA.test(m || '');
  // Mensagens que não são problema nosso ou não pedem ação agora
  const INFO = /network time|\bntp\b|tray|bandeja|paper|papel|energy saver|sleep mode|power sav|near end of life|do not replace until prompted|no action is required|drum|cilindro|imaging unit|unidade de imagem|iu kit|toner/i;
  const informativo = m => !filaTravada(m) && !/jam|atolad|waste|res[ií]duo|failure|fault|falha|elevator|lift/i.test(m || '') && INFO.test(m || '');

  // Tradução palavra a palavra para o que não tem frase pronta (melhor que deixar em inglês)
  const GLOSSARIO = [
    [/\b(output|exit|center|centre) tray\b/gi, 'bandeja de saída'], [/\bfinisher\b/gi, 'finalizador'], [/\bstapler\b/gi, 'grampeador'], [/\bpunch\b/gi, 'furador'], [/\bscanner\b|\bdocument feeder\b|\badf\b/gi, 'alimentador de originais'],
    [/\bbypass tray\b|\bmanual feed tray\b|\bmulti-?purpose tray\b/gi, 'bandeja manual'], [/\btray (\d+)/gi, 'bandeja $1'], [/\btray\b/gi, 'bandeja'],
    [/\bis out of paper\b|\bout of paper\b/gi, 'sem papel'], [/\bis nearly empty\b|\bis almost empty\b/gi, 'quase vazia'], [/\bis empty\b/gi, 'vazia'],
    [/\bis low on paper\b|\bpaper is low\b|\blow paper\b|\bpaper low\b/gi, 'com pouco papel'], [/\bis low\b/gi, 'baixo'],
    [/\bis not in position\b|\bnot inserted\b|\bis not inserted\b|\bis missing\b|\bmissing\b/gi, 'fora do lugar'],
    [/\bis open\b|\bopened\b|\bopen\b/gi, 'aberta'], [/\bis closed\b|\bclosed\b/gi, 'fechada'],
    [/\bsize mismatch\b|\bpaper size mismatch\b/gi, 'tamanho de papel diferente do configurado'], [/\btype mismatch\b|\bpaper type mismatch\b/gi, 'tipo de papel diferente do configurado'],
    [/\bmismatch\b/gi, 'diferente do configurado'], [/\belevator failure\b|\blift failure\b/gi, 'falha no elevador'],
    [/\bfailure\b|\bfault\b/gi, 'falha'], [/\berror\b/gi, 'erro'], [/\bjammed\b|\bjam\b/gi, 'atolamento'],
    [/\bload paper\b|\badd paper\b/gi, 'colocar papel'], [/\bpaper\b/gi, 'papel'], [/\bsize\b/gi, 'tamanho'], [/\btype\b/gi, 'tipo'],
    [/\bcheck\b/gi, 'verificar'], [/\breplace\b/gi, 'trocar'], [/\breset\b/gi, 'reiniciar'], [/\bcover\b/gi, 'tampa'], [/\bdoor\b/gi, 'porta'],
    [/\bfront\b/gi, 'frontal'], [/\bleft\b/gi, 'esquerda'], [/\bright\b/gi, 'direita'], [/\bupper\b|\btop\b/gi, 'superior'], [/\blower\b|\bbottom\b/gi, 'inferior'],
    [/\boutput\b/gi, 'saída'], [/\bfull\b/gi, 'cheia'], [/\bnearly\b|\balmost\b/gi, 'quase'], [/\bjob\b/gi, 'trabalho'], [/\bjobs\b/gi, 'trabalhos'],
    [/\bqueued\b/gi, 'na fila'], [/\bheld\b/gi, 'retido'], [/\bresources\b/gi, 'recursos'], [/\brequired\b|\bneeded\b/gi, 'necessário'],
    [/\bnot available\b|\bunavailable\b/gi, 'indisponível'], [/\bavailable\b/gi, 'disponível'], [/\bdevice\b|\bmachine\b|\bprinter\b/gi, 'impressora'],
    [/\b(\S+) area\b/gi, 'área do $1'], [/\barea\b/gi, 'área'], [/\bservices\b/gi, 'serviços'], [/\bunaffected\b/gi, 'funcionando normalmente'], [/\bthe\b|\ba\b|\ban\b/gi, ''],
    [/\band\b/gi, 'e'], [/\bor\b/gi, 'ou'], [/\bin\b/gi, 'na'], [/\bon\b/gi, 'na'], [/\bat\b/gi, 'em'], [/\bfor\b/gi, 'para'], [/\bwith\b/gi, 'com'], [/\bnot\b/gi, 'não'], [/\bis\b|\bare\b/gi, 'está'],
  ];
  function glossario(t) {
    let s = nome(t);
    for (const [re, pt] of GLOSSARIO) s = s.replace(re, pt);
    s = s.replace(/\s+([.,:;])/g, '$1').replace(/\s+/g, ' ').trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function aviso(msg) {
    const m = String(msg || '').trim();
    const cod = (m.match(/^\d{2,3}-\d{3}(-\d{2})?\s+/) || [''])[0];
    const corpo = m.slice(cod.length);
    const frase = corpo.split(/\.\s/)[0].replace(/\.$/, '');
    const sujeito = s => glossario(s.replace(/^the\s+/i, ''));
    let t = null, r;
    if (/network time protocol|\bntp\b/i.test(frase)) t = 'Erro no horário da rede (NTP). Não afeta a impressão';
    else if (filaTravada(frase)) t = 'Fila travada: trabalho esperando recurso (papel ou bandeja). A impressora não imprime até resolver';
    else if (/energy saver|sleep mode/i.test(frase)) t = 'Modo de economia de energia';
    else if ((r = frase.match(/^tray (\d+)(?: is)? (empty|out of paper)/i))) t = `Bandeja ${r[1]} vazia`;
    else if ((r = frase.match(/^tray (\d+)(?: is)? (nearly|almost) empty|^tray (\d+)(?: is)? low|^tray (\d+) paper (is )?low/i))) t = `Bandeja ${r[1] || r[3] || r[4]} com pouco papel`;
    else if ((r = frase.match(/^(?:load|add) paper (?:in|into|to) tray (\d+)/i))) t = `Colocar papel na bandeja ${r[1]}`;
    else if ((r = frase.match(/tray (\d+).*(size|type) mismatch|(size|type) mismatch.*tray (\d+)/i))) t = `Bandeja ${r[1] || r[4]}: ${/size/i.test(r[2] || r[3]) ? 'tamanho' : 'tipo'} de papel diferente do configurado`;
    else if ((r = frase.match(/tray (\d+).*(elevator|lift).*(failure|fault|error)/i))) t = `Bandeja ${r[1]}: falha no elevador`;
    else if ((r = frase.match(/^tray (\d+) is (open|missing|not inserted)/i))) t = `Bandeja ${r[1]} ${r[2] === 'open' ? 'aberta' : 'fora do lugar'}`;
    else if ((r = frase.match(/^(bypass tray|manual feed tray)/i))) t = 'Bandeja manual: ' + glossario(frase.slice(r[0].length).trim()).toLowerCase();
    else if (/jam/i.test(frase)) t = 'Papel atolado' + ((r = frase.match(/\b(at|in)\s+(.+)$/i)) ? ` (${glossario(r[2]).toLowerCase()})` : '');
    else if (/(door|cover) .*open|open (door|cover)/i.test(frase)) t = 'Porta ou tampa aberta';
    else if ((r = frase.match(/^(.+?) is near end of life/i))) t = `${sujeito(r[1])} perto do fim da vida útil`;
    else if ((r = frase.match(/^(.+?) (is at|has reached|is past) end of life/i))) t = `${sujeito(r[1])} no fim da vida útil`;
    else if ((r = frase.match(/^(.+?) (needs|must) (to )?be replaced/i))) t = `${sujeito(r[1])} precisa ser trocado`;
    else if ((r = frase.match(/^(.+?) is (nearly|almost) full/i))) t = `${sujeito(r[1])} quase cheio`;
    else if ((r = frase.match(/^(.+?) is full/i))) t = `${sujeito(r[1])} cheio`;
    else if ((r = frase.match(/^(.+?) is (very )?low/i))) t = `${sujeito(r[1])} baixo`;
    else if ((r = frase.match(/^(.+?) is empty/i))) t = `${sujeito(r[1])} vazio`;
    else if ((r = frase.match(/^(.+?) is (missing|not installed|not detected)/i))) t = `${sujeito(r[1])} não encontrado`;
    if (!t) t = glossario(/[a-z]{3}/i.test(frase) ? frase : corpo); // sem frase pronta: traduz palavra a palavra
    t = t.replace(/\btray (\d+)/gi, 'bandeja $1');
    if (/^Bandeja/.test(t)) t = t.replace(/\b(cheio|vazio|baixo|trocado|encontrado)\b/g, w => w.slice(0, -1) + 'a');
    if (/do not replace until prompted/i.test(corpo)) t += ' (ainda não precisa trocar)';
    else if (/device services are unaffected|machine is available/i.test(corpo) && !/NTP/.test(t)) t += ' · a impressora continua funcionando';
    return (cod ? cod.trim() + ' · ' : '') + t;
  }

  window.PT = { nome, aviso, informativo, filaTravada };
})();
