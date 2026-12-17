package app.monitor.impressoras;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.OutputStream;

/**
 * Na primeira vez pergunta o site do painel, o usuário e a senha, faz o login e abre o painel do celular (/app).
 * Depois abre direto. Nada fica fixo no app: serve para qualquer instalação do Monitor de Impressoras.
 */
public class MainActivity extends Activity {
    private static final String TELA_CONFIG = "file:///android_asset/configurar.html";
    private static final int PEDIDO_NOTIFICACAO = 7;
    private WebView web;
    private FrameLayout raiz;
    private SharedPreferences prefs;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = Push.prefs(this);

        // O app desenha a tela inteira e nós mesmos deixamos a margem da barra de notificações, da câmera
        // e da barra de navegação. Assim fica igual em todo Android (do 8 ao 16).
        int fundo = Color.parseColor("#0A0D12");
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(fundo);
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        else getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);

        raiz = new FrameLayout(this);
        raiz.setBackgroundColor(fundo);
        raiz.setOnApplyWindowInsetsListener((v, in) -> {
            int l, t, r, b;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets s = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                android.graphics.Insets teclado = in.getInsets(WindowInsets.Type.ime());
                l = s.left; t = s.top; r = s.right; b = Math.max(s.bottom, teclado.bottom);
            } else {
                l = in.getSystemWindowInsetLeft(); t = in.getSystemWindowInsetTop();
                r = in.getSystemWindowInsetRight(); b = in.getSystemWindowInsetBottom();
            }
            v.setPadding(l, t, r, b);
            return Build.VERSION.SDK_INT >= 30 ? WindowInsets.CONSUMED : in.consumeSystemWindowInsets();
        });

        web = new WebView(this);
        web.setBackgroundColor(fundo);
        web.setVerticalScrollBarEnabled(false);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " MonitorImpressorasApp/2");
        web.addJavascriptInterface(new Ponte(), "App");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                String dominio = prefs.getString("dominio", "");
                // só o painel do celular fica dentro do app; admin e o resto abrem no navegador
                if ("file".equals(u.getScheme())) return false;
                if (!dominio.isEmpty() && u.toString().startsWith(dominio + "/app")) return false;
                startActivity(new Intent(Intent.ACTION_VIEW, u));
                return true;
            }
        });
        raiz.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(raiz);

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else abrirInicio();
    }

    private void abrirInicio() {
        String dominio = prefs.getString("dominio", "");
        if (dominio.isEmpty()) web.loadUrl(TELA_CONFIG);
        else web.loadUrl(dominio + "/app");
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    public void onBackPressed() {
        // voltar fecha a janela de detalhes / volta para o painel antes de sair do app
        web.evaluateJavascript("(window.voltar && voltar()) ? 1 : 0", v -> {
            if ("1".equals(v)) return;
            if (web.canGoBack()) web.goBack();
            else finish();
        });
    }

    /** "impressoras.empresa.com.br" -> "https://impressoras.empresa.com.br" */
    static String normalizar(String d) {
        d = d == null ? "" : d.trim();
        while (d.endsWith("/")) d = d.substring(0, d.length() - 1);
        if (!d.startsWith("http://") && !d.startsWith("https://")) d = "https://" + d;
        return d;
    }

    private void js(String codigo) { runOnUiThread(() -> web.evaluateJavascript(codigo, null)); }

    private void ligarNotificacoes() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, PEDIDO_NOTIFICACAO);
            return;
        }
        Push.ligar(this, erro -> runOnUiThread(() -> {
            prefs.edit().putBoolean("notif_decidido", true).apply();
            if (erro != null) {
                Toast.makeText(this, erro, Toast.LENGTH_LONG).show();
                js("window.notificacoesMudaram && notificacoesMudaram(false)");
            } else {
                js("window.notificacoesMudaram && notificacoesMudaram(true)");
            }
        }));
    }

    @Override
    public void onRequestPermissionsResult(int pedido, String[] permissoes, int[] resultados) {
        super.onRequestPermissionsResult(pedido, permissoes, resultados);
        if (pedido != PEDIDO_NOTIFICACAO) return;
        if (resultados.length > 0 && resultados[0] == PackageManager.PERMISSION_GRANTED) ligarNotificacoes();
        else {
            prefs.edit().putBoolean("notif_decidido", true).apply();
            Toast.makeText(this, "Sem permissão, o app não consegue avisar. Dá para liberar nas configurações do Android.", Toast.LENGTH_LONG).show();
            js("window.notificacoesMudaram && notificacoesMudaram(false)");
        }
    }

    /** O que as páginas (configurar.html e /app) podem chamar. */
    class Ponte {
        @JavascriptInterface
        public String dominioSalvo() { return prefs.getString("ultimo_dominio", ""); }

        @JavascriptInterface
        public String servidor() { return prefs.getString("dominio", "").replaceFirst("^https?://", ""); }

        @JavascriptInterface
        public void entrar(String dominio, String usuario, String senha) {
            final String base = normalizar(dominio);
            new Thread(() -> {
                String erro = null, token = null;
                try {
                    JSONObject corpo = new JSONObject().put("usuario", usuario).put("senha", senha);
                    JSONObject r = new JSONObject(Push.http("POST", base + "/api/admin/login", corpo.toString(), null));
                    token = r.optString("token", null);
                    if (token == null) erro = "O servidor não devolveu o login.";
                } catch (java.io.IOException e) {
                    String m = String.valueOf(e.getMessage());
                    if (m.startsWith("HTTP 401")) erro = "Usuário ou senha incorretos.";
                    else if (m.startsWith("HTTP 404")) erro = "Não achei o painel nesse endereço. Confira o site.";
                    else if (m.startsWith("HTTP")) erro = "O servidor respondeu com erro (" + m.substring(5, Math.min(8, m.length())) + ").";
                    else erro = "Não consegui falar com o servidor. Confira o endereço e a internet.";
                } catch (Exception e) {
                    erro = "Esse endereço não parece ser o painel de impressoras.";
                }
                final String tk = token, msg = erro;
                runOnUiThread(() -> {
                    if (tk != null) {
                        prefs.edit().putString("dominio", base).putString("ultimo_dominio", base).putString("sessao", tk).apply();
                        // o # não vai para o servidor: a página lê o login daqui e limpa o endereço
                        web.loadUrl(base + "/app#sessao=" + tk);
                    } else {
                        web.evaluateJavascript("mostrarErro(" + JSONObject.quote(msg) + ")", null);
                    }
                });
            }).start();
        }

        /** A página do painel avisa que entrou: guarda o login e, na primeira vez, já liga as notificações. */
        @JavascriptInterface
        public void logado(String sessao, String perfil) {
            prefs.edit().putString("sessao", sessao).apply();
            if (!prefs.getBoolean("notif_decidido", false)) runOnUiThread(MainActivity.this::ligarNotificacoes);
            else if (Push.ativas(MainActivity.this)) Push.ligar(MainActivity.this, erro -> { }); // renova o registro
        }

        @JavascriptInterface
        public boolean notificacoesAtivas() { return Push.ativas(MainActivity.this); }

        @JavascriptInterface
        public void ativarNotificacoes(boolean ligar, String sessao) {
            if (sessao != null && !sessao.isEmpty()) prefs.edit().putString("sessao", sessao).apply();
            if (ligar) runOnUiThread(MainActivity.this::ligarNotificacoes);
            else Push.desligar(MainActivity.this);
        }

        /** Volta para a tela de entrada (trocar de servidor ou de usuário). */
        @JavascriptInterface
        public void trocarServidor() {
            Push.desligar(MainActivity.this);
            prefs.edit().remove("dominio").remove("sessao").remove("notif_decidido").apply();
            runOnUiThread(() -> { web.clearHistory(); web.loadUrl(TELA_CONFIG); });
        }

        /** Planilhas: o WebView não baixa arquivos sozinho, então o app salva em Downloads e abre. */
        @JavascriptInterface
        public void salvarArquivo(String nome, String base64, String tipo) {
            try {
                byte[] dados = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
                Uri uri = null;
                if (Build.VERSION.SDK_INT >= 29) {
                    android.content.ContentValues v = new android.content.ContentValues();
                    v.put(android.provider.MediaStore.Downloads.DISPLAY_NAME, nome);
                    v.put(android.provider.MediaStore.Downloads.MIME_TYPE, tipo);
                    uri = getContentResolver().insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    try (OutputStream o = getContentResolver().openOutputStream(uri)) { o.write(dados); }
                } else {
                    java.io.File f = new java.io.File(getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS), nome);
                    try (OutputStream o = new java.io.FileOutputStream(f)) { o.write(dados); }
                }
                final Uri u = uri;
                runOnUiThread(() -> {
                    Toast.makeText(MainActivity.this, "Salvo em Downloads: " + nome, Toast.LENGTH_LONG).show();
                    if (u != null) {
                        try { startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, tipo).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)); }
                        catch (Exception ignorado) { /* sem app de planilha: fica só em Downloads */ }
                    }
                });
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "Não consegui salvar o arquivo", Toast.LENGTH_LONG).show());
            }
        }
    }
}
