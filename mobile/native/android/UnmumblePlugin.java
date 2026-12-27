package online.unmumble.app;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "Unmumble")
public class UnmumblePlugin extends Plugin {
    private final ExecutorService queue = Executors.newFixedThreadPool(4);
    private AccountApi api;

    @Override public void load() { api = new AccountApi(getContext()); }
    @Override protected void handleOnDestroy() { queue.shutdownNow(); }

    @PluginMethod public void syncSelection(PluginCall call) {
        SelectionBundle.activate(getContext(), getBridge().getServerBasePath(), call.getString("digest"));
        call.resolve();
    }

    @PluginMethod public void openLogin(PluginCall call) {
        try {
            Uri url = Uri.parse(api.origin + "/mobile/connect").buildUpon()
                .appendQueryParameter("challenge", call.getString("challenge"))
                .appendQueryParameter("state", call.getString("state")).build();
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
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
                call.resolve(api.request(call.getString("method"), call.getString("path"), call.getString("body"), api.account()));
            } catch (Exception error) { call.reject("Could not reach Unmumble"); }
        });
    }
}
