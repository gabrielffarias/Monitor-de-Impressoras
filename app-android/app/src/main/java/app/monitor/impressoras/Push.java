package app.monitor.impressoras;

import android.content.Context;
import android.content.SharedPreferences;

import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Notificações: o app pergunta ao servidor a configuração do Firebase (nada fica fixo no APK),
 * pega o token deste celular e registra no servidor. O servidor manda o alerta na hora em que o agente lê.
 */
final class Push {
    private Push() {}

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("config", Context.MODE_PRIVATE); }
    static boolean ativas(Context c) { return prefs(c).getBoolean("notificacoes", false); }

    /** Liga o Firebase com a configuração guardada (chamado ao abrir o app). */
    static boolean iniciar(Context c) {
        try {
            if (!FirebaseApp.getApps(c).isEmpty()) return true;
            String cfg = prefs(c).getString("firebase", "");
            if (cfg.isEmpty()) return false;
            JSONObject o = new JSONObject(cfg);
            FirebaseOptions op = new FirebaseOptions.Builder()
                    .setApplicationId(o.getString("appId"))
                    .setApiKey(o.getString("apiKey"))
                    .setProjectId(o.getString("projectId"))
                    .setGcmSenderId(o.getString("senderId"))
                    .build();
            FirebaseApp.initializeApp(c, op);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    interface Resultado { void fim(String erro); }

    /** Liga: busca a configuração no servidor, pega o token e registra. erro == null quando deu certo. */
    static void ligar(Context c, Resultado r) {
        final Context app = c.getApplicationContext();
        new Thread(() -> {
            try {
                String dominio = prefs(app).getString("dominio", "");
                JSONObject resp = new JSONObject(http("GET", dominio + "/api/app", null, null));
                JSONObject cfg = resp.optJSONObject("push");
                if (cfg == null) { r.fim("O servidor ainda não está configurado para notificações (Firebase)."); return; }
                prefs(app).edit().putString("firebase", cfg.toString()).apply();
                if (!iniciar(app)) { r.fim("Não consegui iniciar as notificações."); return; }
                FirebaseMessaging.getInstance().setAutoInitEnabled(true);
                FirebaseMessaging.getInstance().getToken().addOnCompleteListener(t -> {
                    if (!t.isSuccessful() || t.getResult() == null) { r.fim("Não consegui registrar este celular."); return; }
                    new Thread(() -> {
                        String erro = registrar(app, t.getResult());
                        if (erro == null) prefs(app).edit().putBoolean("notificacoes", true).putString("token_push", t.getResult()).apply();
                        r.fim(erro);
                    }).start();
                });
            } catch (Exception e) {
                r.fim("Sem conexão com o servidor.");
            }
        }).start();
    }

    /** Desliga: tira este celular da lista do servidor. */
    static void desligar(Context c) {
        final Context app = c.getApplicationContext();
        final String token = prefs(app).getString("token_push", "");
        final String dominio = prefs(app).getString("dominio", ""), sessao = prefs(app).getString("sessao", "");
        prefs(app).edit().putBoolean("notificacoes", false).apply();
        if (token.isEmpty() || dominio.isEmpty()) return;
        new Thread(() -> {
            try {
                JSONObject b = new JSONObject().put("acao", "remover").put("token", token);
                http("POST", dominio + "/api/app", b.toString(), sessao);
            } catch (Exception ignorado) { }
        }).start();
    }

    /** Manda o token para o servidor (também quando o Firebase troca o token). */
    static String registrar(Context c, String token) {
        try {
            String dominio = prefs(c).getString("dominio", ""), sessao = prefs(c).getString("sessao", "");
            if (dominio.isEmpty() || sessao.isEmpty()) return "Entre de novo no app.";
            JSONObject b = new JSONObject().put("acao", "registrar").put("token", token);
            http("POST", dominio + "/api/app", b.toString(), sessao);
            return null;
        } catch (Exception e) {
            return "Não consegui registrar este celular no servidor.";
        }
    }

    static String http(String metodo, String url, String corpo, String sessao) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestMethod(metodo);
        if (sessao != null) c.setRequestProperty("x-sessao", sessao);
        if (corpo != null) {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            try (OutputStream o = c.getOutputStream()) { o.write(corpo.getBytes(StandardCharsets.UTF_8)); }
        }
        int st = c.getResponseCode();
        InputStream in = st < 400 ? c.getInputStream() : c.getErrorStream();
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        if (in != null) { byte[] buf = new byte[4096]; int n; while ((n = in.read(buf)) > 0) b.write(buf, 0, n); }
        String txt = b.toString("UTF-8");
        if (st >= 400) throw new java.io.IOException("HTTP " + st + " " + txt);
        return txt;
    }
}
