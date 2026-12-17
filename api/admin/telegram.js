import { json, rota } from '../../lib/http.js';
import { ehAdmin } from '../../lib/auth.js';
import { enviarTelegram } from '../../lib/telegram.js';

export default rota(async (req, res) => {
  if (!(await ehAdmin(req))) return json(res, 401, { erro: 'faça login' });
  const ok = await enviarTelegram('🔔 Teste do monitor de impressoras: o Telegram está funcionando.');
  json(res, ok ? 200 : 500, ok ? { ok } : { erro: 'Falhou. Confira TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID na Vercel.' });
});
