package online.unmumble.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Outline;
import android.view.View;
import android.view.ViewOutlineProvider;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.stream.Collectors;
import org.json.JSONObject;

public final class TranslateActivity extends Activity {
    private final ExecutorService queue = Executors.newSingleThreadExecutor();
    private WebView popup;
    private String text;
    private AccountApi api;
    private SharedPreferences preferences;
    private String account;
    private String study;
    private volatile boolean popupReady;

    @SuppressLint("SetJavaScriptEnabled")
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setResult(RESULT_CANCELED); // Never replace text in an editable host.
        Intent intent = getIntent();
        String key = Intent.ACTION_PROCESS_TEXT.equals(intent.getAction()) ? Intent.EXTRA_PROCESS_TEXT :
            Intent.ACTION_SEND.equals(intent.getAction()) ? Intent.EXTRA_TEXT : null;
        if (key == null || !"text/plain".equals(intent.getType())) { finish(); return; }
        CharSequence value = intent.getCharSequenceExtra(key);
        if (value == null || value.length() == 0) { finish(); return; }
        text = value.length() > 5000 ? "" : value.toString();
        api = new AccountApi(this);
        preferences = getSharedPreferences("selection", MODE_PRIVATE);
        popup = new WebView(this);
        popup.setBackgroundColor(Color.TRANSPARENT);
        popup.getSettings().setJavaScriptEnabled(true);
        popup.getSettings().setAllowFileAccess(false);
        popup.getSettings().setAllowContentAccess(false);
        popup.getSettings().setBlockNetworkLoads(true);
        popup.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
        });
        popup.addJavascriptInterface(new SelectionBridge(), "UnmumbleSelection");
        popup.setOutlineProvider(new ViewOutlineProvider() {
            @Override public void getOutline(View view, Outline outline) {
                outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), dp(24));
            }
        });
        popup.setClipToOutline(true);
        setContentView(popup);
        int width = Math.min((int)(getResources().getDisplayMetrics().widthPixels * 0.94), dp(480));
        int height = Math.min((int)(getResources().getDisplayMetrics().heightPixels * 0.8), dp(360));
        getWindow().setLayout(width, height);
        String updated = SelectionBundle.read(this);
        if (updated == null) { loadEmbedded(); return; }
        popup.loadDataWithBaseURL(null, updated, "text/html", "utf-8", null);
        // A broken popup must not strand the user even if the main app booted normally.
        popup.postDelayed(() -> {
            if (!popupReady && !isFinishing() && !isDestroyed()) loadEmbedded();
        }, 3000);
    }

    private void loadEmbedded() {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(getAssets().open("public/selection.html")))) {
            popup.loadDataWithBaseURL(null, reader.lines().collect(Collectors.joining("\n")), "text/html", "utf-8", null);
        } catch (Exception error) { finish(); }
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private void evaluate(String script) {
        runOnUiThread(() -> {
            if (!isFinishing() && !isDestroyed()) popup.evaluateJavascript(script, null);
        });
    }

    private final class SelectionBridge {
        @JavascriptInterface public void postMessage(String raw) {
            if (queue.isShutdown()) return;
            // Local controls must still respond while a translation is in flight.
            final JSONObject message;
            final String op;
            try {
                message = new JSONObject(raw);
                op = message.getString("operation");
            } catch (org.json.JSONException invalid) { return; }
            if (op.equals("close")) { runOnUiThread(TranslateActivity.this::finish); return; }
            if (op.equals("ready")) popupReady = true;
            if (op.equals("consent")) {
                preferences.edit().putBoolean("selectionConsentV1", true).apply();
                return;
            }
            if (op.equals("theme")) {
                String theme = message.optString("theme");
                if (theme.equals("light") || theme.equals("dark")) preferences.edit().putString("theme", theme).apply();
                return;
            }
            queue.execute(() -> {
                int id = 0;
                try {
                    if (op.equals("ready")) {
                        // Pin the course for this popup, including its eventual Save and Undo.
                        account = api.account();
                        study = api.study();
                        String theme = preferences.getString("theme", "");
                        boolean approved = preferences.getBoolean("selectionConsentV1", false);
                        evaluate("window.showSelection(" + JSONObject.quote(text) + "," + JSONObject.quote(theme) + "," + approved + "," + JSONObject.quote(study) + ")");
                        return;
                    }
                    id = message.getInt("id");
                    if (!api.account().equals(account)) {
                        evaluate("window.receiveSelectionResponse({id:" + id + ",status:401})");
                        return;
                    }
                    JSONObject data = message.getJSONObject("data");
                    String method = "POST", path;
                    switch (op) {
                        case "session": path = "/api/session"; method = "GET"; break;
                        case "translate": path = "/api/translate"; break;
                        case "lookup": path = "/api/phrases/lookup"; break;
                        case "save": path = "/api/phrases"; break;
                        case "read":
                        case "undo":
                            path = "/api/phrases?id=" + Uri.encode(data.getString("id"));
                            method = op.equals("read") ? "GET" : "DELETE";
                            break;
                        default: return;
                    }
                    JSONObject result = api.request(method, AccountApi.studyPath(path, study),
                        method.equals("POST") ? data.toString() : null, account);
                    result.put("id", id);
                    evaluate("window.receiveSelectionResponse(" + result + ")");
                } catch (Exception error) {
                    evaluate("window.receiveSelectionResponse({id:" + id + ",status:0})");
                }
            });
        }
    }

    @Override protected void onDestroy() {
        queue.shutdownNow();
        if (popup != null) {
            popup.removeJavascriptInterface("UnmumbleSelection");
            popup.destroy();
        }
        super.onDestroy();
    }
}
