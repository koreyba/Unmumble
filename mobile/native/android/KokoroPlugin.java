package online.unmumble.app;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtSession;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.HashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;

@CapacitorPlugin(name = "Kokoro")
public class KokoroPlugin extends Plugin {
    private final ExecutorService inference = Executors.newSingleThreadExecutor();
    private KokoroFiles files;
    private OrtSession session;
    private OrtSession.RunOptions active;
    private volatile long generation;

    private KokoroFiles files() throws Exception {
        if (files == null) files = new KokoroFiles(getContext());
        return files;
    }

    @PluginMethod public void state(PluginCall call) {
        try {
            call.resolve(KokoroDownload.state(getContext(), files()));
        } catch (Exception error) {
            call.reject("Cannot check speech files");
        }
    }

    @PluginMethod public void download(PluginCall call) {
        try {
            if (!KokoroDownload.state(getContext(), files()).optBoolean("supported")) {
                throw new IllegalStateException("Speech unsupported");
            }
            KokoroDownload.schedule(getContext(), files(), call.getBoolean("wifiOnly", true));
            call.resolve();
        } catch (KokoroFiles.NoSpace error) {
            call.reject("Not enough space", "QuotaExceededError");
        } catch (Exception error) {
            call.reject("Cannot start speech download");
        }
    }

    @PluginMethod public void cancel(PluginCall call) {
        KokoroDownload.cancel(getContext());
        call.resolve();
    }

    @PluginMethod public void remove(PluginCall call) {
        KokoroDownload.cancel(getContext());
        stop();
        inference.execute(() -> {
            try {
                files().remove();
                call.resolve();
            } catch (Exception error) {
                call.reject("Cannot remove speech files");
            }
        });
    }

    @PluginMethod public void open(PluginCall call) {
        try {
            if (!files().ready()) throw new IOException("Incomplete speech files");
            JSObject result = new JSObject();
            result.put("directory", files.root.getAbsolutePath() + "/");
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Cannot open speech files");
        }
    }

    @PluginMethod public void run(PluginCall call) {
        long current = generation;
        inference.execute(() -> {
            try {
                String voice = call.getString("voice", "");
                float speed = call.getFloat("speed", 0f);
                JSONArray ids = call.getArray("ids");
                if (!voice.matches("[ab][fm]_[a-z]+") || !(speed >= .7f && speed <= 1.3f)
                    || ids == null || ids.length() == 0 || ids.length() > 120 || current != generation
                    || !files().ready()) throw new IllegalArgumentException();
                byte[] audio = synthesize(voice, speed, ids, current);
                if (current != generation) throw new IllegalStateException("Cancelled");
                JSObject result = new JSObject();
                result.put("pcm", Base64.encodeToString(audio, Base64.NO_WRAP));
                call.resolve(result);
            } catch (Exception | LinkageError error) {
                call.reject("Cannot synthesize speech");
            }
        });
    }

    private byte[] synthesize(String voice, float speed, JSONArray ids, long current) throws Exception {
        long[][] tokens = new long[1][ids.length() + 2];
        for (int i = 0; i < ids.length(); i++) {
            int id = ids.getInt(i);
            if (id < 0 || id > 177) throw new IllegalArgumentException();
            tokens[0][i + 1] = id;
        }
        byte[] style = new byte[256 * Float.BYTES];
        try (RandomAccessFile file = new RandomAccessFile(new File(files.root, voice + ".bin"), "r")) {
            file.seek((long)ids.length() * style.length);
            file.readFully(style);
        }
        var env = OrtEnvironment.getEnvironment();
        if (session == null) {
            env.setTelemetry(false);
            try (var options = new OrtSession.SessionOptions()) {
                options.setIntraOpNumThreads(Math.min(Runtime.getRuntime().availableProcessors(), 3));
                options.setInterOpNumThreads(1);
                options.setCPUArenaAllocator(false);
                options.setMemoryPatternOptimization(false);
                session = env.createSession(files.model.getAbsolutePath(), options);
            }
        }
        try (var input = OnnxTensor.createTensor(env, tokens);
             var rate = OnnxTensor.createTensor(env, new float[] {speed});
             var embedding = OnnxTensor.createTensor(env,
                ByteBuffer.wrap(style).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer(), new long[] {1, 256});
             var options = new OrtSession.RunOptions()) {
            var feeds = new HashMap<String, OnnxTensor>();
            feeds.put("input_ids", input);
            feeds.put("style", embedding);
            feeds.put("speed", rate);
            synchronized (this) {
                if (current != generation) throw new IllegalStateException("Cancelled");
                active = options;
            }
            try (var output = session.run(feeds, options)) {
                var samples = ((OnnxTensor)output.get(0)).getFloatBuffer();
                var pcm = ByteBuffer.allocate(samples.remaining() * Float.BYTES).order(ByteOrder.LITTLE_ENDIAN);
                pcm.asFloatBuffer().put(samples);
                return pcm.array();
            } finally {
                synchronized (this) { active = null; }
            }
        }
    }

    private synchronized void stop() {
        generation++;
        try {
            if (active != null) active.setTerminate(true);
        } catch (OrtException ignored) {}
        inference.execute(() -> {
            try {
                if (session != null) session.close();
            } catch (OrtException ignored) {}
            session = null;
        });
    }

    @PluginMethod public void release(PluginCall call) {
        stop();
        call.resolve();
    }

    @Override protected void handleOnDestroy() {
        stop();
        inference.shutdown();
    }
}
