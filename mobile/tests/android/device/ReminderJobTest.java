package online.unmumble.app;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.PersistableBundle;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Calendar;
import java.util.concurrent.TimeUnit;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

// Run only on a disposable device-test install. The app talks to a loopback fixture on the emulator.
public class ReminderJobTest {
    private Context context;
    private SharedPreferences state;
    private JobScheduler jobs;
    private NotificationManager notifications;
    private DeviceSession session;

    @Before public void setup() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        context = instrumentation.getTargetContext();
        assumeTrue(context.getPackageName().equals("online.unmumble.app.local"));
        if (Build.VERSION.SDK_INT >= 33) {
            instrumentation.getUiAutomation().grantRuntimePermission(context.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
        }
        session = new DeviceSession(context);
        session.setStudy("en");
        session.save("localTestAccountNoExternalServiceIsCalled01");
        state = ReminderJob.prefs(context);
        state.edit().clear().commit();
        jobs = context.getSystemService(JobScheduler.class);
        notifications = context.getSystemService(NotificationManager.class);
    }

    @After public void cleanup() {
        if (session != null) session.clear();
    }

    private void runCheck(int count, Runnable beforeResponse) throws Exception {
        runCheck(200, count, beforeResponse);
    }

    private void runCheck(int status, int count, Runnable beforeResponse) throws Exception {
        try (ServerSocket server = new ServerSocket(8799, 1, InetAddress.getByName("127.0.0.1"))) {
            server.setSoTimeout(10000);
            Calendar now = Calendar.getInstance();
            int minute = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
            ReminderJob.configure(context, minute, "en", session.generation());
            int id = state.getInt("job", -1);
            // Bring the real scheduled job forward to the current minute.
            long slot = now.getTimeInMillis();
            state.edit().putLong("slot", slot).apply();
            PersistableBundle extras = new PersistableBundle();
            extras.putLong("slot", slot);
            assertEquals(JobScheduler.RESULT_SUCCESS, jobs.schedule(
                new JobInfo.Builder(id, new ComponentName(context, ReminderJob.class))
                    .setExtras(extras).setOverrideDeadline(0).build()));
            try (Socket client = server.accept()) {
                client.setSoTimeout(5000);
                var input = new BufferedReader(new InputStreamReader(client.getInputStream(), StandardCharsets.US_ASCII));
                String request = input.readLine();
                assertTrue(request.startsWith("GET /api/practice-memory?practiceBoard=count-v1&timeZone="));
                assertEquals(session.study().equals("de"), request.contains("&study=de "));
                while (!input.readLine().isEmpty()) { /* drain headers */ }
                beforeResponse.run();
                String body = "{\"format\":\"count-v1\",\"dueCount\":" + count + "}";
                String response = "HTTP/1.1 " + status + " Result\r\nConnection: close\r\nContent-Length: " + body.length() + "\r\n\r\n" + body;
                client.getOutputStream().write(response.getBytes(StandardCharsets.US_ASCII));
            }
            // Cancellation can drop the pending job while its network callback is still executing.
            ReminderJob.checks.submit(() -> {}).get(5, TimeUnit.SECONDS);
            for (int i = 0; i < 100 && jobs.getPendingJob(id) != null; i++) Thread.sleep(50);
            assertNull(jobs.getPendingJob(id));
        }
    }

    @Test public void onlyPendingReviewsNotifyAndSignOutCancels() throws Exception {
        runCheck(0, () -> {});
        assertEquals(0, notifications.getActiveNotifications().length);
        assertEquals(1, jobs.getAllPendingJobs().size());
        session.setStudy("de");
        runCheck(7, () -> {});
        for (int i = 0; i < 50 && notifications.getActiveNotifications().length == 0; i++) Thread.sleep(50);
        assertEquals(1, notifications.getActiveNotifications().length);
        var active = notifications.getActiveNotifications()[0];
        Notification posted = active.getNotification();
        assertTrue(posted.extras.getString(Notification.EXTRA_TEXT).contains("7"));
        assertNotNull(posted.contentIntent);
        Uri review = Uri.parse("https://" + context.getString(R.string.app_link_host) + "/practice?tab=review&from=reminder&study=de");
        Intent target = new Intent(Intent.ACTION_VIEW, review, context, MainActivity.class);
        assertEquals(PendingIntent.getActivity(context, active.getId(), target,
            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE), posted.contentIntent);
        assertTrue(state.contains("lastDay"));
        session.clear();
        assertFalse(state.getBoolean("enabled", false));
        assertTrue(jobs.getAllPendingJobs().isEmpty());
        assertTrue(state.contains("lastDay"));
    }

    @Test public void changingStudyLanguageDropsOldCountsWithoutLosingOptIn() throws Exception {
        session.setStudy("de");
        assertEquals("de", new AccountApi(context).study());
        runCheck(5, () -> session.setStudy("en"));
        assertTrue(state.getBoolean("enabled", false));
        assertEquals(1, jobs.getAllPendingJobs().size());
        assertFalse(state.contains("lastDay"));
        assertEquals(0, notifications.getActiveNotifications().length);
    }

    @Test public void disablingDuringTheRequestDropsTheResult() throws Exception {
        runCheck(5, () -> ReminderJob.disable(context));
        assertFalse(state.contains("lastDay"));
        assertTrue(jobs.getAllPendingJobs().isEmpty());
        assertEquals(0, notifications.getActiveNotifications().length);
    }

    @Test public void expiredSessionStopsFurtherReminders() throws Exception {
        runCheck(401, 3, () -> {});
        assertFalse(state.getBoolean("enabled", false));
        assertTrue(jobs.getAllPendingJobs().isEmpty());
        assertEquals(0, notifications.getActiveNotifications().length);
    }

    @Test public void openingTheAppDuringTheRequestSuppressesTheAlert() throws Exception {
        try {
            runCheck(3, () -> ReminderJob.setForeground(context, true));
            assertFalse(state.contains("lastDay"));
            assertEquals(1, jobs.getAllPendingJobs().size());
            assertEquals(0, notifications.getActiveNotifications().length);
        } finally {
            ReminderJob.setForeground(context, false);
        }
    }

    @Test public void onlyRestoreMissingWorkAfterOptIn() {
        ReminderJob.restoreIfMissing(context);
        assertTrue(jobs.getAllPendingJobs().isEmpty());
        ReminderJob.configure(context, 487, "en", session.generation());
        jobs.cancel(state.getInt("job", -1));
        ReminderJob.restoreIfMissing(context);
        assertEquals(1, jobs.getAllPendingJobs().size());
        assertEquals(487, state.getInt("minute", -1));
        assertTrue(jobs.getAllPendingJobs().get(0).isPersisted());
    }

    @Test public void guestCourseSurvivesSignInAndSignOut() throws Exception {
        session.clear();
        session.setStudy("de");
        AccountApi popup = new AccountApi(context);
        assertTrue(popup.account().isEmpty());
        assertEquals("de", popup.study());
        session.save("localTestAccountNoExternalServiceIsCalled01");
        assertEquals("de", popup.study());
        session.clear();
        assertTrue(popup.account().isEmpty());
        assertEquals("de", popup.study());
    }

    @Test public void accountReplacementCancelsPendingWork() throws Exception {
        int generation = session.generation();
        ReminderJob.configure(context, 0, "en", generation);
        session.setStudy("de");
        session.save("localTestAccountNoExternalServiceIsCalled02");
        assertEquals("de", session.study());
        assertThrows(IllegalStateException.class, () -> ReminderJob.configure(context, 0, "en", generation));
        assertFalse(state.getBoolean("enabled", false));
        assertTrue(jobs.getAllPendingJobs().isEmpty());
    }
}
