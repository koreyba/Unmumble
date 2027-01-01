package online.unmumble.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.PersistableBundle;
import com.getcapacitor.JSObject;
import java.io.IOException;
import java.util.Arrays;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

public final class KokoroDownload extends JobService {
    private static final int ID = 733;
    private static final String SESSION = "session";
    private static final java.util.concurrent.ExecutorService downloads = Executors.newSingleThreadExecutor();
    private static volatile JobParameters active;
    private static Call request;
    private static volatile boolean noSpace;
    private static volatile long waitingBytes = -1;

    private static boolean wifi(Context context, Network network) {
        var caps = context.getSystemService(ConnectivityManager.class).getNetworkCapabilities(network);
        return caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
    }

    static boolean supported(Context context) {
        return android.os.Process.is64Bit()
            && !context.getSystemService(android.app.ActivityManager.class).isLowRamDevice();
    }

    static JSObject state(Context context, KokoroFiles files) {
        var job = context.getSystemService(JobScheduler.class).getPendingJob(ID);
        boolean waiting = job != null && job.getExtras().getBoolean("wifiOnly")
            && !wifi(context, context.getSystemService(ConnectivityManager.class).getActiveNetwork());
        long cached = waitingBytes;
        long bytes = waiting && cached >= 0 ? cached : files.loaded();
        waitingBytes = waiting ? bytes : -1;
        JSObject state = files.state(bytes);
        boolean pending = job != null && !state.optBoolean("ready");
        state.put("native", true);
        state.put("supported", supported(context));
        state.put("downloading", pending);
        state.put("waitingForWifi", pending && waiting);
        if (noSpace) state.put("quotaExceeded", true);
        return state;
    }

    static synchronized void schedule(Context context, KokoroFiles files, boolean wifiOnly) throws IOException {
        var jobs = context.getSystemService(JobScheduler.class);
        if (files.ready() || jobs.getPendingJob(ID) != null) return;
        noSpace = false;
        waitingBytes = -1;
        files.prepare();
        var options = new PersistableBundle();
        options.putBoolean("wifiOnly", wifiOnly);
        options.putString(SESSION, UUID.randomUUID().toString());
        var job = new JobInfo.Builder(ID, new ComponentName(context, KokoroDownload.class)).setExtras(options);
        if (wifiOnly && Build.VERSION.SDK_INT >= 28) {
            job.setRequiredNetwork(new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build());
        } else {
            job.setRequiredNetworkType(wifiOnly ? JobInfo.NETWORK_TYPE_UNMETERED : JobInfo.NETWORK_TYPE_ANY);
        }
        if (jobs.schedule(job.build()) != JobScheduler.RESULT_SUCCESS) throw new IOException("Cannot schedule download");
    }

    static synchronized void cancel(Context context) {
        context.getSystemService(JobScheduler.class).cancel(ID);
        stop();
    }

    private static synchronized void stop() {
        active = null;
        waitingBytes = -1;
        if (request != null) request.cancel();
        request = null;
    }

    // Android may parcel the stop callback separately. The fixed job ID is
    // reused after cancellation, so it cannot identify a download on its own.
    static boolean sameSession(int id, String session, int otherId, String otherSession) {
        return id == otherId && session != null && session.equals(otherSession);
    }

    @Override public boolean onStartJob(JobParameters params) {
        synchronized (KokoroDownload.class) {
            var job = getSystemService(JobScheduler.class).getPendingJob(ID);
            if (job == null || !sameSession(params.getJobId(), params.getExtras().getString(SESSION),
                job.getId(), job.getExtras().getString(SESSION))) return false;
            active = params;
            waitingBytes = -1;
        }
        downloads.execute(() -> {
            boolean retry = false;
            try {
                var files = new KokoroFiles(this);
                var network = Build.VERSION.SDK_INT >= 28 ? params.getNetwork()
                    : getSystemService(ConnectivityManager.class).getActiveNetwork();
                if (network == null || (params.getExtras().getBoolean("wifiOnly") && !wifi(this, network))) {
                    retry = true;
                } else {
                    install(params, files, network);
                }
            } catch (KokoroFiles.NoSpace error) {
                noSpace = true;
            } catch (Exception | OutOfMemoryError ignored) {
                // Keep completed chunks. Only an explicit user action retries a failed installation.
            } finally {
                synchronized (KokoroDownload.class) {
                    if (params == active) {
                        stop();
                        jobFinished(params, retry);
                    }
                }
            }
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        synchronized (KokoroDownload.class) {
            if (active == null || !sameSession(params.getJobId(), params.getExtras().getString(SESSION),
                active.getJobId(), active.getExtras().getString(SESSION))) return false;
            stop();
            return true;
        }
    }

    private void install(JobParameters params, KokoroFiles files, Network network) throws Exception {
        // Pin both DNS and sockets to the selected network. Losing Wi-Fi must
        // never cause an in-flight download to continue over mobile data.
        var client = new OkHttpClient.Builder().socketFactory(network.getSocketFactory())
            .dns(host -> Arrays.asList(network.getAllByName(host))).followRedirects(false)
            .callTimeout(120, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build();
        for (var part : files.parts) {
            if (params != active) return;
            if (part.valid()) continue;
            byte[] bytes = fetch(params, client, files.origin + part.name, part.size);
            if (!part.matches(bytes)) throw new IOException("Damaged speech file");
            synchronized (KokoroDownload.class) {
                if (params != active) return;
                if (files.root.getUsableSpace() < bytes.length) throw new KokoroFiles.NoSpace();
                part.store(bytes);
            }
        }
        synchronized (KokoroDownload.class) {
            if (params == active) files.complete();
        }
    }

    private static byte[] fetch(JobParameters params, OkHttpClient client, String url, int size) throws Exception {
        for (int attempt = 0; ; attempt++) {
            Call call = client.newCall(new Request.Builder().url(url).build());
            synchronized (KokoroDownload.class) {
                if (params != active) throw new IOException("Cancelled");
                request = call;
            }
            try (Response response = call.execute()) {
                if (response.code() == 200) {
                    var source = response.body().source();
                    byte[] data = source.readByteArray(size);
                    if (!source.exhausted()) throw new IOException("Unexpected file size");
                    return data;
                }
                int delay = Integer.parseInt(response.header("Retry-After", "2"));
                if (attempt >= 2 || (response.code() != 429 && response.code() != 503) || delay < 0 || delay > 120) {
                    throw new IOException("Download failed");
                }
                for (int i = 0; i < delay; i++) {
                    if (call.isCanceled()) throw new IOException("Cancelled");
                    Thread.sleep(1000);
                }
            }
        }
    }
}
