// Notificações push no app Android pelo Firebase Cloud Messaging (FCM, API HTTP v1). Sem dependências.
//
// Variáveis na Vercel:
//   FIREBASE_SERVICE_ACCOUNT  conteúdo do JSON da conta de serviço (Firebase → Configurações → Contas de serviço → Gerar chave)
//   FIREBASE_APP_CONFIG       conteúdo do google-services.json do app Android (o app lê daqui, nada fica fixo no APK)
import { createSign } from 'node:crypto';
import { q } from './db.js';

const json = v => { try { return v ? JSON.parse(v) : null; } catch { return null; } };

// Configuração que o app usa para se registrar no Firebase (são dados públicos do app, não segredo)
export function configApp() {
  const g = json(process.env.FIREBASE_APP_CONFIG);
  const c = g?.client?.find(x => x.client_info?.android_client_info?.package_name === 'app.monitor.impressoras') || g?.client?.[0];
  if (!g || !c) return null;
  return {
    projectId: g.project_info?.project_id,
    senderId: g.project_info?.project_number,
    appId: c.client_info?.mobilesdk_app_id,
    apiKey: c.api_key?.[0]?.current_key,
  };
}
export const pushLigado = () => !!(configApp() && json(process.env.FIREBASE_SERVICE_ACCOUNT));

let cache = { token: null, expira: 0 };
async function tokenGoogle(conta) {
  if (cache.token && Date.now() < cache.expira) return cache.token;
  const agora = Math.floor(Date.now() / 1000);
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const corpo = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: conta.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', iat: agora, exp: agora + 3600,
  })}`;
  const assinatura = createSign('RSA-SHA256').update(corpo).sign(conta.private_key, 'base64url');
  const r = await fetch(process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token', {   // URL trocável só para testes
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${corpo}.${assinatura}` }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error('Google recusou a conta de serviço: ' + (j.error_description || j.error || r.status));
  cache = { token: j.access_token, expira: Date.now() + (j.expires_in - 120) * 1000 };
  return cache.token;
}

// Manda para todos os celulares registrados. Devolve quantos receberam.
export async function enviarPush(titulo, texto, dados = {}) {
  const conta = json(process.env.FIREBASE_SERVICE_ACCOUNT);
  if (!conta) return 0;
  const aparelhos = await q('SELECT token FROM dispositivos');
  if (!aparelhos.length) return 0;
  let ok = 0;
  try {
    const acesso = await tokenGoogle(conta);
    for (const { token } of aparelhos) {
      const r = await fetch(`${process.env.FCM_URL || 'https://fcm.googleapis.com'}/v1/projects/${conta.project_id}/messages:send`, {
        method: 'POST', headers: { Authorization: `Bearer ${acesso}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: {
          token,
          notification: { title: titulo, body: texto },
          data: Object.fromEntries(Object.entries(dados).map(([k, v]) => [k, String(v)])),
          android: { priority: 'high', notification: { channel_id: 'alertas', tag: dados.tag || undefined } },
        } }),
      });
      if (r.ok) { ok++; continue; }
      const j = await r.json().catch(() => ({}));
      // aparelho desinstalou o app ou trocou de token: tira da lista
      if (r.status === 404 || /UNREGISTERED/.test(JSON.stringify(j))) await q('DELETE FROM dispositivos WHERE token = $1', [token]);
      else console.error('push falhou', r.status, JSON.stringify(j).slice(0, 300));
    }
  } catch (e) { console.error('push:', e.message); }
  return ok;
}
