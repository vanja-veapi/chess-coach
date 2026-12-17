package rs.sah.mentor;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.IOException;

/**
 * Cela igra je u assets/ (index.html + Stockfish: stockfish.js, stockfish.wasm).
 * Fajlove serviramo sa izmišljene https adrese direktno iz aplikacije — ništa ne ide
 * na internet, a stranica dobija pravo poreklo, pa rade localStorage i Web Worker.
 */
public class MainActivity extends Activity {
    private static final String HOST = "https://sah.mentor.local/";
    private static final int BG = 0xFF262421;

    private WebView web;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);

        web = new WebView(this);
        web.setBackgroundColor(BG);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.setWebViewClient(new AssetClient());
        setContentView(web);
        web.loadUrl(HOST + "index.html");
    }

    /** Servira fajlove iz assets/ i blokira sve ostale adrese. */
    private class AssetClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            String url = request.getUrl().toString();
            if (!url.startsWith(HOST)) return blocked();
            String path = request.getUrl().getPath();
            if (path == null || path.equals("/")) path = "/index.html";
            try {
                return new WebResourceResponse(mime(path), null, getAssets().open(path.substring(1)));
            } catch (IOException e) {
                return blocked();
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true; // nema navigacije van igre
        }
    }

    private static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "utf-8", null);
    }

    private static String mime(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".js")) return "application/javascript";
        if (path.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
