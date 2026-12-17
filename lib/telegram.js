const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
export { esc };

export async function enviarTelegram(html) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) { console.warn('Telegram não configurado'); return false; }
  try {
    const r = await fetch(`${process.env.TELEGRAM_API || 'https://api.telegram.org'}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: html, parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error('Telegram', r.status, await r.text());
    return r.ok;
  } catch (e) { console.error('Telegram falhou', e.message); return false; }
}
