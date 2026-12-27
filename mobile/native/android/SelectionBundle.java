package online.unmumble.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** Points at the last ready bundle, never the download scheduled for the next launch. */
final class SelectionBundle {
    private static SharedPreferences state(Context context) {
        return context.getSharedPreferences("selection-bundle", Context.MODE_PRIVATE);
    }

    static void activate(Context context, String basePath, String digest) {
        SharedPreferences.Editor edit = state(context).edit().clear();
        if (digest != null && !digest.isEmpty() && basePath != null) {
            // Only Capacitor supplies this directory. The web app supplies the expected digest.
            edit.putString("base", basePath).putString("digest", digest)
                .putString("binary", context.getApplicationInfo().sourceDir);
        }
        edit.apply();
    }

    static String read(Context context) {
        SharedPreferences prefs = state(context);
        if (!context.getApplicationInfo().sourceDir.equals(prefs.getString("binary", ""))) return null;
        try {
            File root = new File(prefs.getString("base", "")).getCanonicalFile();
            if (!root.getName().matches("[a-f0-9]{64}") ||
                !root.getPath().startsWith(context.getFilesDir().getCanonicalPath() + File.separator)) return null;
            File file = new File(root, "selection.html").getCanonicalFile();
            long size = file.length();
            if (!root.equals(file.getParentFile()) || size <= 0 || size > 512 * 1024) return null;
            byte[] data = new byte[(int) size];
            try (DataInputStream input = new DataInputStream(new FileInputStream(file))) {
                input.readFully(data);
            }
            String digest = Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(data), Base64.NO_WRAP);
            if (digest.equals(prefs.getString("digest", ""))) return new String(data, StandardCharsets.UTF_8);
        } catch (Exception unavailable) {
            // Live Update may have cleaned the old bundle during a simultaneous app launch.
        }
        return null;
    }
}
