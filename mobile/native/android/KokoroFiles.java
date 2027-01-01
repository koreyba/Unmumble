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
    private long modelSize;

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

        boolean present(long length) {
            return name.startsWith("model.") ? length >= offset + size : length == size;
        }

        boolean matches(byte[] bytes) throws Exception {
            return MessageDigest.isEqual(sha, MessageDigest.getInstance("SHA-256").digest(bytes));
        }

        boolean valid() throws Exception {
            if (!present(file.length())) return false;
            var digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[Math.min(size, 64 * 1024)];
            try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
                input.seek(offset);
                for (int left = size; left > 0; left -= buffer.length) {
                    int count = Math.min(left, buffer.length);
                    input.readFully(buffer, 0, count);
                    digest.update(buffer, 0, count);
                }
            }
            return MessageDigest.isEqual(sha, digest.digest());
        }

        void store(byte[] bytes) throws IOException {
            try (RandomAccessFile output = new RandomAccessFile(file, "rw")) {
                // Repair in place: subsequent chunks have independent checksums.
                if (!name.startsWith("model.")) output.setLength(0);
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
            for (int i = 0; i < list.length(); i++) {
                JSONObject spec = list.getJSONObject(i);
                String name = spec.getString("name");
                boolean chunk = name.startsWith("model.");
                Part part = new Part(spec, chunk ? model : new File(root, name), chunk ? modelSize : 0);
                if (chunk) modelSize += part.size;
                total += part.size;
                parts.add(part);
            }
        }
    }

    long loaded() {
        long bytes = 0;
        long length = model.length();
        for (Part part : parts) {
            if (part.present(part.file == model ? length : part.file.length())) bytes += part.size;
        }
        return bytes;
    }

    boolean installed() {
        return marker.exists();
    }

    boolean canOpen() {
        return installed() && model.length() == modelSize;
    }

    boolean ready() {
        return canOpen() && loaded() == total;
    }

    JSObject state(long bytes) {
        JSObject state = new JSObject();
        state.put("ready", bytes == total && canOpen());
        state.put("loaded", bytes);
        state.put("total", total);
        return state;
    }

    static final class NoSpace extends IOException {}

    byte[] readVoice(String voice) throws Exception {
        String name = voice + ".bin";
        for (Part part : parts) {
            if (!part.name.equals(name)) continue;
            try (RandomAccessFile input = new RandomAccessFile(part.file, "r")) {
                byte[] bytes = new byte[part.size];
                input.readFully(bytes);
                if (part.matches(bytes)) return bytes;
                throw new IOException("Damaged speech voice");
            } catch (IOException error) {
                clearMarker();
                throw error;
            }
        }
        throw new IOException("Unknown voice");
    }

    void prepare() throws IOException {
        if (!root.isDirectory() && !root.mkdirs()) throw new IOException("Missing speech directory");
        clearMarker();
        if (model.length() > modelSize) {
            try (RandomAccessFile output = new RandomAccessFile(model, "rw")) { output.setLength(modelSize); }
        }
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
