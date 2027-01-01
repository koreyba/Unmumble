package online.unmumble.app;

import android.Manifest;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "ReviewReminders", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public final class ReminderPlugin extends Plugin {
    @Override public void load() {
        getBridge().execute(() -> ReminderJob.restoreIfMissing(getContext()));
    }

    @Override protected void handleOnStart() { ReminderJob.setForeground(getContext(), true); }
    @Override protected void handleOnStop() { ReminderJob.setForeground(getContext(), false); }

    private boolean canPrompt() {
        return !ReminderJob.prefs(getContext()).getBoolean("enabled", false)
            && ReminderNotification.permissionRequired(getContext())
            && getPermissionState("notifications") == PermissionState.PROMPT;
    }

    @PluginMethod public void read(PluginCall call) {
        SharedPreferences state = ReminderJob.prefs(getContext());
        DeviceSession session = new DeviceSession(getContext());
        call.resolve(new JSObject()
            .put("generation", session.generation())
            .put("signedIn", !session.read().isEmpty())
            .put("enabled", state.getBoolean("enabled", false))
            .put("minute", state.getInt("minute", ReminderSchedule.DEFAULT_MINUTE))
            .put("blocked", !ReminderNotification.allowed(getContext()) && !canPrompt()));
    }

    @PluginMethod public void save(PluginCall call) {
        if (!call.getBoolean("enabled", false)) {
            int minute = call.getInt("minute", -1);
            if (minute < 0 || minute >= 1440) {
                call.reject("Invalid time");
                return;
            }
            ReminderJob.prefs(getContext()).edit().putInt("minute", minute).apply();
            ReminderJob.disable(getContext());
            read(call);
        } else if (canPrompt()) {
            requestPermissionForAlias("notifications", call, "permissionResult");
        } else {
            enable(call);
        }
    }

    @PermissionCallback private void permissionResult(PluginCall call) {
        getBridge().execute(() -> enable(call));
    }

    private void enable(PluginCall call) {
        try {
            if (ReminderNotification.allowed(getContext())) {
                ReminderJob.configure(getContext(), call.getInt("minute", -1), call.getString("language", "en"),
                    call.getInt("generation", -1));
            }
            read(call);
        } catch (Exception error) {
            call.reject("Could not schedule reminder");
        }
    }

    @PluginMethod public void setLanguage(PluginCall call) {
        SharedPreferences state = ReminderJob.prefs(getContext());
        if (state.getBoolean("enabled", false)) state.edit().putString("language", call.getString("language", "en")).apply();
        call.resolve();
    }

    @PluginMethod public void openSettings(PluginCall call) {
        try {
            getActivity().startActivity(ReminderNotification.settings(getContext()));
            call.resolve();
        } catch (Exception unavailable) {
            call.reject("Android settings unavailable");
        }
    }
}
