package online.unmumble.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class DeviceSession {
    private static final String NAME = "unmumble-session";
    private final Context context;
    private final SharedPreferences storage;

    DeviceSession(Context context) {
        this.context = context.getApplicationContext();
        storage = context.getSharedPreferences(NAME, Context.MODE_PRIVATE);
    }

    private static SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(NAME)) return (SecretKey) store.getKey(NAME, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(NAME,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    // A non-secret generation lets a pending permission dialog detect a change of account.
    int generation() { return storage.getInt("generation", 0); }

    // The selection popup can translate for guests, so the course outlives a session.
    String study() { return storage.getString("study", "en"); }

    void setStudy(String code) {
        if (code == null || !code.matches("[a-z]{2}")) throw new IllegalArgumentException();
        synchronized (ReminderJob.class) {
            if (code.equals(study())) return;
            ReminderJob.invalidate(context);
            if (!storage.edit().putString("study", code).commit()) throw new IllegalStateException();
        }
    }

    String read() {
        String data = storage.getString("value", null);
        if (data == null) return "";
        try {
            String[] parts = data.split(":");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            return new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception unavailable) {
            return "";
        }
    }

    void save(String value) throws Exception {
        if (!value.matches("[A-Za-z0-9_-]{43}")) throw new IllegalArgumentException();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        String encoded = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" +
            Base64.encodeToString(cipher.doFinal(value.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
        synchronized (ReminderJob.class) {
            ReminderJob.disable(context);
            if (!storage.edit().putString("value", encoded).putInt("generation", generation() + 1).commit()) {
                throw new IllegalStateException();
            }
        }
    }

    void clear() {
        synchronized (ReminderJob.class) {
            ReminderJob.disable(context);
            storage.edit().remove("value").putInt("generation", generation() + 1).apply();
        }
    }
}
