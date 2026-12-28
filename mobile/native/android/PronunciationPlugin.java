package online.unmumble.app;

import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;

@CapacitorPlugin(name = "Pronunciation")
public class PronunciationPlugin extends Plugin {
    // Keep engine initialization, taps, callbacks and activity lifecycle on the UI thread.
    private TextToSpeech engine;
    private boolean ready;
    private boolean paused;
    private PluginCall current;
    private long sequence;

    @Override public void load() {
        getBridge().injectScriptBeforeLoad("pronunciation.js");
    }

    @PluginMethod public void speak(PluginCall call) {
        String text = call.getString("text", "");
        if (text.trim().isEmpty() || text.length() > TextToSpeech.getMaxSpeechInputLength()) {
            call.reject("Invalid phrase");
            return;
        }
        getBridge().executeOnMainThread(() -> {
            if (paused) {
                call.resolve();
                return;
            }
            cancel();
            current = call;
            sequence++;
            if (ready) play();
            else if (engine == null) {
                try {
                    engine = new TextToSpeech(getContext(), status ->
                        getBridge().executeOnMainThread(() -> initialized(status)));
                } catch (RuntimeException error) {
                    finish(true);
                }
            }
        });
    }

    private void initialized(int status) {
        if (engine == null) return;
        if (status != TextToSpeech.SUCCESS) {
            release();
            finish(true);
            return;
        }
        engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) {}
            @Override public void onDone(String id) { complete(id, false); }
            @Override public void onStop(String id, boolean interrupted) { complete(id, false); }
            @Override public void onError(String id) { complete(id, true); }
        });
        ready = true;
        if (current != null) play();
    }

    private void play() {
        try {
            if (engine.setLanguage(Locale.US) < TextToSpeech.LANG_AVAILABLE ||
                engine.speak(current.getString("text"), TextToSpeech.QUEUE_FLUSH, null,
                    Long.toString(sequence)) != TextToSpeech.SUCCESS) {
                finish(true);
            }
        } catch (RuntimeException error) {
            release();
            finish(true);
        }
    }

    private void complete(String id, boolean failed) {
        getBridge().executeOnMainThread(() -> {
            // Stopping the previous phrase may report completion after the next tap.
            if (Long.toString(sequence).equals(id)) finish(failed);
        });
    }

    private void finish(boolean failed) {
        if (current == null) return;
        if (failed) current.reject("Could not pronounce the phrase");
        else current.resolve();
        current = null;
    }

    @PluginMethod public void stop(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            cancel();
            call.resolve();
        });
    }

    private void cancel() {
        if (current == null) return;
        if (ready) engine.stop();
        finish(false);
    }

    private void release() {
        if (engine != null) engine.shutdown();
        engine = null;
        ready = false;
    }

    @Override protected void handleOnResume() { paused = false; }
    @Override protected void handleOnPause() {
        paused = true;
        cancel();
    }
    @Override protected void handleOnDestroy() {
        cancel();
        release();
    }
}
