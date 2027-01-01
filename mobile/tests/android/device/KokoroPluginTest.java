package online.unmumble.app;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.RandomAccessFile;
import java.util.Arrays;
import org.json.JSONObject;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;

// Explicit opt-in on a disposable device-test install, with the loopback
// fixture from node scripts/kokoro-smoke.mjs --serve and adb reverse tcp:8799 tcp:8799.
public class KokoroPluginTest {
    private static String evaluate(ActivityScenario<MainActivity> app, String script) throws Exception {
        var result = new ArrayBlockingQueue<String>(1);
        app.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(script, result::add));
        return result.poll(10, TimeUnit.SECONDS);
    }

    private static void waitFor(ActivityScenario<MainActivity> app, String variable, String expected) throws Exception {
        for (int i = 0; i < 300; i++) {
            String result = evaluate(app, variable);
            if (result != null && !result.equals("null")) {
                assertEquals(expected, result);
                return;
            }
            Thread.sleep(200);
        }
        fail("No result from " + variable);
    }

    private static void verifyIdleReleaseAfterReload(ActivityScenario<MainActivity> app) throws Exception {
        var plugin = new AtomicReference<KokoroPlugin>();
        app.onActivity(activity -> plugin.set((KokoroPlugin)activity.getBridge().getPlugin("Kokoro").getInstance()));
        // Inspect the native resource on its owning thread without exposing
        // model internals through the production bridge.
        var inference = KokoroPlugin.class.getDeclaredField("inference");
        var session = KokoroPlugin.class.getDeclaredField("session");
        inference.setAccessible(true);
        session.setAccessible(true);
        var executor = (ScheduledExecutorService)inference.get(plugin.get());
        assertTrue(executor.submit(() -> session.get(plugin.get()) != null).get(5, TimeUnit.SECONDS));
        app.onActivity(activity -> activity.getBridge().getWebView().reload());
        assertTrue(executor.schedule(() -> session.get(plugin.get()) == null, 21, TimeUnit.SECONDS)
            .get(30, TimeUnit.SECONDS));
    }

    @Test public void repairingOneChunkKeepsVerifiedNeighbours() throws Exception {
        var context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File file = File.createTempFile("speech", ".onnx", context.getCacheDir());
        try (RandomAccessFile bytes = new RandomAccessFile(file, "rw")) {
            bytes.writeBytes("123xxx789");
            var spec = new JSONObject().put("name", "model.001").put("size", 3)
                .put("sha", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
            var part = new KokoroFiles.Part(spec, file, 3);
            assertFalse(part.valid());
            part.store(new byte[]{97, 98, 99});
            assertTrue(part.valid());
            bytes.seek(0);
            assertEquals("123abc789", bytes.readLine());
        } finally { file.delete(); }
    }

    @Test public void speechViaWebViewAndNativeBridge() throws Exception {
        var context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assumeTrue(context.getPackageName().equals("online.unmumble.app.local"));
        assumeTrue("true".equals(InstrumentationRegistry.getArguments().getString("kokoro")));
        String[] assets = context.getAssets().list("public/assets");
        assertFalse(Arrays.stream(assets).anyMatch(name -> name.endsWith(".wasm") || name.endsWith(".onnx")));
        String module = Arrays.stream(assets).filter(name -> name.matches("kokoro-[\\w-]+\\.js")).findFirst().get();
        try (var app = ActivityScenario.launch(MainActivity.class)) {
            waitFor(app, "window.unmumbleKokoro && true", "true");
            evaluate(app, """
                (async () => {
                  const engine = await import(location.origin + '/assets/%s');
                  await engine.removeModel();
                  await engine.downloadModel();
                  const state = await engine.getModelState();
                  if (!state.ready || !state.native || state.total !== state.loaded) throw new Error('incomplete');
                  const chunks = [];
                  const audio = await engine.synthesize({
                    text: 'We walked across the river. The old bridge looked beautiful in the morning light.',
                    speed: 1, voice: 'af_heart',
                    onChunk: (pcm, progress) => {
                      if (!pcm.every(Number.isFinite) || !pcm.some(s => Math.abs(s) > .01)) throw new Error('silent');
                      chunks.push(progress);
                    },
                  });
                  if (audio.size < 48000 || chunks.join() !== '0.5,1') throw new Error('missing chunks');
                  window.speechResult = true;
                })().catch(error => { window.speechResult = String(error); });
                """.replace("%s", module));
            waitFor(app, "window.speechResult", "true");
            verifyIdleReleaseAfterReload(app);
            waitFor(app, "window.unmumbleKokoro && true", "true");
            evaluate(app, """
                (async () => {
                  const engine = await import(location.origin + '/assets/%s');
                  await engine.removeModel();
                  if ((await engine.getModelState()).loaded !== 0) throw new Error('not removed');
                  window.removed = true;
                })().catch(error => { window.removed = String(error); });
                """.replace("%s", module));
            waitFor(app, "window.removed", "true");
        }
    }
}
