package online.unmumble.app;

import android.content.Context;
import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

// The release manifest is bundled with the APK. No remote URL, filename,
// checksum or model version can be supplied by the page.
final class KokoroFiles {
    final File root;
    final File model;
    final String origin;
    final List<Part> parts = new ArrayList<>();
    private final File marker;
    private long total;

    static final class Part {
        final String name;
        final File file;
        final int size;
        final long offset;
        final byte[] sha = new byte[32];

        Part(JSONObject spec, File file, long offset) throws Exception {
            this.name = spec.getString("name");
            this.file = file;
            this.offset = offset;
            size = spec.getInt("size");
            String hex = spec.getString("sha");
            for (int i = 0; i < sha.length; i++) sha[i] = (byte)Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        }

        boolean present() {
            return file.length() >= offset + size;
        }

        boolean matches(byte[] bytes) throws Exception {
            return MessageDigest.isEqual(sha, MessageDigest.getInstance("SHA-256").digest(bytes));
        }

        boolean valid() throws Exception {
            if (!present()) return false;
            byte[] data = new byte[size];
            try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
                input.seek(offset);
                input.readFully(data);
            }
            return matches(data);
        }

        void store(byte[] bytes) throws IOException {
            try (RandomAccessFile output = new RandomAccessFile(file, "rw")) {
                output.setLength(offset);
                output.seek(offset);
                output.write(bytes);
            }
        }
    }

    KokoroFiles(Context context) throws Exception {
        root = new File(context.getFilesDir(), "kokoro-v1");
        model = new File(root, "model.onnx");
        marker = new File(root, ".complete");
        try (var input = context.getAssets().open("kokoro.json")) {
            var out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int n;
            while ((n = input.read(buffer)) != -1) out.write(buffer, 0, n);
            var manifest = new JSONObject(out.toString("UTF-8"));
            origin = context.getString(R.string.api_origin) + manifest.getString("path");
            var list = manifest.getJSONArray("files");
            long offset = 0;
            for (int i = 0; i < list.length(); i++) {
                JSONObject spec = list.getJSONObject(i);
                String name = spec.getString("name");
                boolean chunk = name.startsWith("model.");
                Part part = new Part(spec, chunk ? model : new File(root, name), chunk ? offset : 0);
                if (chunk) offset += part.size;
                total += part.size;
                parts.add(part);
            }
        }
    }

    long loaded() {
        long bytes = 0;
        for (Part part : parts) if (part.present()) bytes += part.size;
        return bytes;
    }

    boolean ready() {
        return marker.exists() && loaded() == total;
    }

    JSObject state() {
        JSObject state = new JSObject();
        long bytes = loaded();
        state.put("ready", bytes == total && marker.exists());
        state.put("loaded", bytes);
        state.put("total", total);
        return state;
    }

    static final class NoSpace extends IOException {}

    void prepare() throws IOException {
        if (!root.isDirectory() && !root.mkdirs()) throw new IOException("Missing speech directory");
        clearMarker();
        if (root.getUsableSpace() < total - loaded() + 16 * 1024 * 1024) throw new NoSpace();
    }

    void complete() throws IOException {
        if (loaded() != total || !marker.createNewFile()) throw new IOException("Incomplete speech files");
    }

    void clearMarker() throws IOException {
        if (marker.exists() && !marker.delete()) throw new IOException("Cannot reset speech files");
    }

    void remove() throws IOException {
        clearMarker();
        File[] files = root.listFiles();
        if (files != null) for (File file : files) if (!file.delete()) throw new IOException("Cannot remove speech file");
        if (root.exists() && !root.delete()) throw new IOException("Cannot remove speech directory");
    }
}
