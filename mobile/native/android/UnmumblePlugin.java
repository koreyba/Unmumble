package online.unmumble.app;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "Unmumble")
public class UnmumblePlugin extends Plugin {
    private final ExecutorService queue = Executors.newFixedThreadPool(4);
    private AccountApi api;

    @Override public void load() { api = new AccountApi(getContext()); }
    @Override protected void handleOnDestroy() { queue.shutdownNow(); }

    // Capacitor forwards both the launch intent and subsequent singleTask intents here.
    @Override protected void handleOnNewIntent(Intent intent) {
        if (Intent.ACTION_VIEW.equals(intent.getAction())) openAppLink(intent.getData());
    }

    @Override public Boolean shouldOverrideLoad(Uri url) {
        // Absolute links inside the app should also stay in the local, signed UI.
        return openAppLink(url) ? Boolean.TRUE : null;
    }

    private boolean openAppLink(Uri url) {
        if (url == null || !("https".equals(url.getScheme()) || "http".equals(url.getScheme()))) return false;
        String host = getContext().getString(R.string.app_link_host);
        if (!host.equalsIgnoreCase(url.getHost()) || url.getUserInfo() != null) return false;
        int port = url.getPort();
        if (port != -1 && port != ("https".equals(url.getScheme()) ? 443 : 80)) return false;
        String path = url.getPath();
        if (path == null || path.isEmpty()) path = "/";
        else if (path.length() > 1 && path.endsWith("/")) path = path.substring(0, path.length() - 1);
        String[] paths = getContext().getResources().getStringArray(R.array.app_link_paths);
        if (!Arrays.asList(paths).contains(path)) return false;

        Uri target = Uri.parse(getBridge().getLocalUrl()).buildUpon()
            .path(path).encodedQuery(url.getEncodedQuery()).encodedFragment(url.getEncodedFragment()).build();
        getBridge().getWebView().post(() -> getBridge().getWebView().loadUrl(target.toString()));
        return true;
    }

    @PluginMethod public void supportsDictation(PluginCall call) { call.resolve(); }

    @PluginMethod public void setStudy(PluginCall call) {
        queue.execute(() -> {
            try {
                api.setStudy(call.getString("code"));
                call.resolve();
            } catch (Exception error) { call.reject("Could not save study language"); }
        });
    }

    @PluginMethod public void syncSelection(PluginCall call) {
        SelectionBundle.activate(getContext(), getBridge().getServerBasePath(), call.getString("digest"));
        call.resolve();
    }

    @PluginMethod public void openLogin(PluginCall call) {
        try {
            Uri.Builder url = Uri.parse(api.origin + "/mobile/connect").buildUpon()
                .appendQueryParameter("challenge", call.getString("challenge"))
                .appendQueryParameter("state", call.getString("state"));
            String study = call.getString("study");
            if (study != null) url.appendQueryParameter("study", study);
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, url.build()).addCategory(Intent.CATEGORY_BROWSABLE));
            call.resolve();
        } catch (Exception error) { call.reject("Could not open browser"); }
    }

    @PluginMethod public void exchange(PluginCall call) {
        queue.execute(() -> {
            try {
                api.exchange(call.getString("code"), call.getString("verifier"));
                call.resolve();
            } catch (Exception error) { call.reject("Could not connect account"); }
        });
    }

    @PluginMethod public void request(PluginCall call) {
        queue.execute(() -> {
            try {
                String streamId = call.getString("streamId");
                call.resolve(api.request(call.getString("method"), call.getString("path"), call.getString("body"),
                    api.account(), streamId == null ? null : line ->
                        notifyListeners("chatChunk", new JSObject().put("streamId", streamId).put("line", line))));
            } catch (Exception error) { call.reject("Could not reach Unmumble"); }
        });
    }
}
