package app.monitor.impressoras;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * App bem simples: na primeira vez pergunta o endereço do painel, o usuário e a senha,
 * faz o login no servidor e abre o admin já logado. Depois abre direto.
 * Nada fica fixo no app: serve para qualquer instalação do Monitor de Impressoras.
 */
public class MainActivity extends Activity {
    private static final String TELA_CONFIG = "file:///android_asset/configurar.html";
    private WebView web;
    private SharedPreferences prefs;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("config", MODE_PRIVATE);

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0A0D12"));
        web.setVerticalScrollBarEnabled(false);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " MonitorImpressorasApp/1");
        web.addJavascriptInterface(new Ponte(), "App");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                String dominio = prefs.getString("dominio", "");
                // links do próprio painel ficam no app; o resto abre no navegador
                if (!dominio.isEmpty() && u.toString().startsWith(dominio)) return false;
                if ("file".equals(u.getScheme())) return false;
                startActivity(new Intent(Intent.ACTION_VIEW, u));
                return true;
            }
        });
        setContentView(web);

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else abrirInicio();
    }

    private void abrirInicio() {
        String dominio = prefs.getString("dominio", "");
        if (dominio.isEmpty()) web.loadUrl(TELA_CONFIG);
        else web.loadUrl(dominio + "/admin");
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    /** "impressoras.empresa.com.br" -> "https://impressoras.empresa.com.br" */
    static String normalizar(String d) {
        d = d == null ? "" : d.trim();
        while (d.endsWith("/")) d = d.substring(0, d.length() - 1);
        if (!d.startsWith("http://") && !d.startsWith("https://")) d = "https://" + d;
        return d;
    }

    /** O que a tela de configuração (configurar.html) pode chamar. */
    class Ponte {
        @JavascriptInterface
        public String dominioSalvo() { return prefs.getString("ultimo_dominio", ""); }

        @JavascriptInterface
        public void entrar(String dominio, String usuario, String senha) {
            final String base = normalizar(dominio);
            new Thread(() -> {
                String erro = null, token = null;
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL(base + "/api/admin/login").openConnection();
                    c.setConnectTimeout(15000);
                    c.setReadTimeout(20000);
                    c.setRequestMethod("POST");
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    JSONObject corpo = new JSONObject();
                    corpo.put("usuario", usuario);
                    corpo.put("senha", senha);
                    try (OutputStream o = c.getOutputStream()) { o.write(corpo.toString().getBytes(StandardCharsets.UTF_8)); }
                    int st = c.getResponseCode();
                    InputStream in = st < 400 ? c.getInputStream() : c.getErrorStream();
                    String txt = ler(in);
                    JSONObject r = txt.isEmpty() ? new JSONObject() : new JSONObject(txt);
                    if (st == 200 && r.has("token")) token = r.getString("token");
                    else if (st == 404) erro = "Não achei o painel nesse endereço. Confira o site.";
                    else erro = r.optString("erro", "O servidor respondeu " + st);
                } catch (org.json.JSONException e) {
                    erro = "Esse endereço não parece ser o painel de impressoras.";
                } catch (Exception e) {
                    erro = "Não consegui falar com o servidor. Confira o endereço e a internet.";
                }
                final String tk = token, msg = erro;
                runOnUiThread(() -> {
                    if (tk != null) {
                        prefs.edit().putString("dominio", base).putString("ultimo_dominio", base).apply();
                        // o # não vai para o servidor: o admin lê o login daqui e limpa o endereço
                        web.loadUrl(base + "/admin#sessao=" + tk);
                    } else {
                        web.evaluateJavascript("mostrarErro(" + JSONObject.quote(msg) + ")", null);
                    }
                });
            }).start();
        }

        /** Planilhas do admin: o WebView não baixa arquivos sozinho, então o app salva em Downloads e abre. */
        @JavascriptInterface
        public void salvarArquivo(String nome, String base64, String tipo) {
            try {
                byte[] dados = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
                Uri uri;
                if (android.os.Build.VERSION.SDK_INT >= 29) {
                    android.content.ContentValues v = new android.content.ContentValues();
                    v.put(android.provider.MediaStore.Downloads.DISPLAY_NAME, nome);
                    v.put(android.provider.MediaStore.Downloads.MIME_TYPE, tipo);
                    uri = getContentResolver().insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    try (OutputStream o = getContentResolver().openOutputStream(uri)) { o.write(dados); }
                } else {
                    java.io.File f = new java.io.File(getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS), nome);
                    try (OutputStream o = new java.io.FileOutputStream(f)) { o.write(dados); }
                    uri = null;
                }
                final Uri u = uri;
                runOnUiThread(() -> {
                    android.widget.Toast.makeText(MainActivity.this, "Salvo em Downloads: " + nome, android.widget.Toast.LENGTH_LONG).show();
                    if (u != null) {
                        try {
                            Intent abrir = new Intent(Intent.ACTION_VIEW).setDataAndType(u, tipo).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            startActivity(abrir);
                        } catch (Exception ignorado) { /* sem app de planilha: fica só em Downloads */ }
                    }
                });
            } catch (Exception e) {
                runOnUiThread(() -> android.widget.Toast.makeText(MainActivity.this, "Não consegui salvar o arquivo", android.widget.Toast.LENGTH_LONG).show());
            }
        }

        /** Chamado pelo admin (botão "Trocar servidor") para voltar à tela inicial do app. */
        @JavascriptInterface
        public void trocarServidor() {
            prefs.edit().remove("dominio").apply();
            runOnUiThread(() -> { web.clearHistory(); web.loadUrl(TELA_CONFIG); });
        }
    }

    private static String ler(InputStream in) throws java.io.IOException {
        if (in == null) return "";
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
        return b.toString("UTF-8");
    }
}
