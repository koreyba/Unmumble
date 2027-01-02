package online.unmumble.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.PersistableBundle;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import okhttp3.Call;
import okhttp3.Response;
import org.json.JSONObject;

public final class ReminderJob extends JobService {
    // Replacing a running job stops it. Alternate IDs so tomorrow is armed before today's network read.
    private static final int FIRST = 731, SECOND = 732;
    // A check is invalid as soon as the user opens the app or changes settings/session.
    private static long revision;
    private static boolean foreground;
    static final ExecutorService checks = Executors.newSingleThreadExecutor();
    private JobParameters running;
    private Call request;

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("review-reminders", MODE_PRIVATE);
    }

    static synchronized void setForeground(Context context, boolean visible) {
        foreground = visible;
        if (visible) invalidate(context);
    }

    // Drop any in-flight count from the previous course without changing the schedule.
    static synchronized void invalidate(Context context) {
        revision++;
        ReminderNotification.cancel(context);
    }

    static synchronized void disable(Context context) {
        revision++;
        // Keep lastDay across toggle changes, even when a request is still in flight.
        prefs(context).edit().remove("enabled").remove("slot").commit();
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        scheduler.cancel(FIRST);
        scheduler.cancel(SECOND);
        ReminderNotification.cancel(context);
    }

    // Called with the class lock held. Preserve the running job until it calls jobFinished.
    private static boolean schedule(Context context, int minute, boolean replace) {
        long now = System.currentTimeMillis();
        long slot = new ReminderSchedule(minute, TimeZone.getDefault()).next(now);
        SharedPreferences state = prefs(context);
        int previous = state.getInt("job", SECOND);
        int id = previous == FIRST ? SECOND : FIRST;
        PersistableBundle extras = new PersistableBundle();
        extras.putLong("slot", slot);
        JobInfo job = new JobInfo.Builder(id, new ComponentName(context, ReminderJob.class))
            .setPersisted(true).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setMinimumLatency(slot - now).setExtras(extras).build();
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler.schedule(job) != JobScheduler.RESULT_SUCCESS) return false;
        state.edit().putBoolean("enabled", true).putInt("minute", minute)
            .putLong("slot", slot).putInt("job", id).apply();
        if (replace) {
            revision++;
            scheduler.cancel(previous);
        }
        return true;
    }

    static synchronized void configure(Context context, int minute, String language, int generation) {
        DeviceSession session = new DeviceSession(context);
        if (session.generation() != generation || session.read().isEmpty()) throw new IllegalStateException("Session changed");
        if (!schedule(context, minute, true)) throw new IllegalStateException("Schedule failed");
        // The bridge runs off the UI thread. Flush the schedule before acknowledging the toggle.
        if (!prefs(context).edit().putString("language", language).commit()) {
            disable(context);
            throw new IllegalStateException("Could not save reminder");
        }
    }

    public static final class ClockChange extends BroadcastReceiver {
        @Override public void onReceive(Context context, Intent intent) {
            synchronized (ReminderJob.class) {
                SharedPreferences state = prefs(context);
                if (!state.getBoolean("enabled", false)) return;
                schedule(context, state.getInt("minute", ReminderSchedule.DEFAULT_MINUTE), true);
            }
        }
    }

    static synchronized void restoreIfMissing(Context context) {
        // Android may remove persisted jobs when the app is force-stopped.
        SharedPreferences state = prefs(context);
        if (!state.getBoolean("enabled", false)) return;
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler.getPendingJob(state.getInt("job", FIRST)) == null) {
            schedule(context, state.getInt("minute", ReminderSchedule.DEFAULT_MINUTE), true);
        }
    }

    private boolean eligible(long slot, TimeZone zone) {
        SharedPreferences state = prefs(this);
        return !foreground && state.getBoolean("enabled", false) && ReminderNotification.allowed(this)
            && zone.equals(TimeZone.getDefault()) && new ReminderSchedule(state.getInt("minute", 0), zone)
                .canPost(slot, System.currentTimeMillis(), state.getInt("lastDay", -1));
    }

    @Override public boolean onStartJob(JobParameters params) {
        long slot = params.getExtras().getLong("slot");
        TimeZone zone = TimeZone.getDefault();
        long started;
        synchronized (ReminderJob.class) {
            SharedPreferences state = prefs(this);
            if (slot != state.getLong("slot", -1) || params.getJobId() != state.getInt("job", -1)) return false;
            if (!schedule(this, state.getInt("minute", ReminderSchedule.DEFAULT_MINUTE), false)) {
                jobFinished(params, true);
                return true;
            }
            ReminderNotification.cancel(this);
            if (!eligible(slot, zone)) return false;
            running = params;
            started = revision;
        }
        checks.execute(() -> check(params, slot, zone, started));
        return true;
    }

    private void check(JobParameters params, long slot, TimeZone zone, long started) {
        try {
            AccountApi api = new AccountApi(this);
            String token = api.account();
            if (token.isEmpty()) return;
            String study = api.study();
            Call call = api.reviewCount(zone.getID(), token, study);
            synchronized (ReminderJob.class) {
                if (running != params || revision != started) return;
                request = call;
            }
            JSONObject body;
            try (Response response = call.execute()) {
                if (response.code() == 401) {
                    synchronized (ReminderJob.class) {
                        if (running == params && started == revision) disable(this);
                    }
                    return;
                }
                if (response.code() != 200) return;
                body = new JSONObject(response.body().string());
            }
            if (!"count-v1".equals(body.optString("format"))) return;
            if (!(body.opt("dueCount") instanceof Integer count) || count < 1) return;
            SharedPreferences state = prefs(this);
            ReminderNotification notification = new ReminderNotification(this, state.getString("language", "en"));
            synchronized (ReminderJob.class) {
                if (running != params || started != revision || !eligible(slot, zone)) return;
                int day = new ReminderSchedule(state.getInt("minute", 0), zone).day(slot);
                if (state.edit().putInt("lastDay", day).commit()) notification.show(count, study);
            }
        } catch (Exception unavailable) {
            // No cached counts, retries or catch-up alerts. Tomorrow's check is already scheduled.
        } finally {
            synchronized (ReminderJob.class) {
                if (running == params) {
                    running = null;
                    request = null;
                    jobFinished(params, false);
                }
            }
        }
    }

    @Override public boolean onStopJob(JobParameters params) {
        synchronized (ReminderJob.class) {
            // Android can deliver a new JobParameters instance for the stop callback.
            if (running != null && running.getJobId() == params.getJobId()) {
                running = null;
                if (request != null) request.cancel();
                request = null;
            }
        }
        return false;
    }
}
