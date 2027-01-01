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
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.HashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;

@CapacitorPlugin(name = "Kokoro")
public class KokoroPlugin extends Plugin {
    private final ScheduledExecutorService inference = Executors.newSingleThreadScheduledExecutor();
    private ScheduledFuture<?> idle;
    private KokoroFiles files;
    private OrtSession session;
    private String currentVoice;
    private byte[] styles;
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
            if (!KokoroDownload.supported(getContext())) {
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
            // The preceding state() already checked every file. Recheck the
            // marker and model size here, then verify the chosen voice on use.
            if (!KokoroDownload.supported(getContext()) || !files().canOpen()) throw new IOException("Incomplete speech files");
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
            cancelIdleRelease();
            try {
                String voice = call.getString("voice", "");
                float speed = call.getFloat("speed", 0f);
                JSONArray ids = call.getArray("ids");
                if (!voice.matches("[ab][fm]_[a-z]+") || !(speed >= .7f && speed <= 1.3f)
                    || ids == null || ids.length() == 0 || ids.length() > 120 || current != generation
                    || !files().installed()) throw new IllegalArgumentException();
                byte[] audio = synthesize(voice, speed, ids, current);
                if (current != generation) throw new IllegalStateException("Cancelled");
                JSObject result = new JSObject();
                result.put("pcm", Base64.encodeToString(audio, Base64.NO_WRAP));
                // Reloading the WebView can discard the JavaScript release timer.
                idle = inference.schedule(this::closeSession, 20, TimeUnit.SECONDS);
                call.resolve(result);
            } catch (Exception | LinkageError | OutOfMemoryError error) {
                closeSession();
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
        if (!voice.equals(currentVoice)) {
            styles = files().readVoice(voice);
            currentVoice = voice;
        }
        int width = 256 * Float.BYTES;
        var style = ByteBuffer.wrap(styles, ids.length() * width, width).order(ByteOrder.LITTLE_ENDIAN);
        var env = OrtEnvironment.getEnvironment();
        if (session == null) {
            env.setTelemetry(false);
            try (var options = new OrtSession.SessionOptions()) {
                options.setIntraOpNumThreads(Math.min(Runtime.getRuntime().availableProcessors(), 3));
                options.setInterOpNumThreads(1);
                options.setCPUArenaAllocator(false);
                options.setMemoryPatternOptimization(false);
                session = env.createSession(files.model.getAbsolutePath(), options);
            } catch (OrtException error) {
                if (error.getCode() == OrtException.OrtErrorCode.ORT_INVALID_PROTOBUF
                    || error.getCode() == OrtException.OrtErrorCode.ORT_INVALID_GRAPH) files.clearMarker();
                throw error;
            }
        }
        try (var input = OnnxTensor.createTensor(env, tokens);
             var rate = OnnxTensor.createTensor(env, new float[] {speed});
             var embedding = OnnxTensor.createTensor(env,
                style.asFloatBuffer(), new long[] {1, 256});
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
        inference.execute(this::closeSession);
    }

    private void cancelIdleRelease() {
        if (idle != null) idle.cancel(false);
        idle = null;
    }

    // Only the inference executor owns the ONNX session and its last voice.
    private void closeSession() {
        cancelIdleRelease();
        currentVoice = null;
        styles = null;
        try {
            if (session != null) session.close();
        } catch (OrtException | LinkageError | OutOfMemoryError ignored) {}
        session = null;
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
