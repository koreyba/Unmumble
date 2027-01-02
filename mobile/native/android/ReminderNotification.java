package online.unmumble.app;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationCompat;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.stream.Collectors;
import java.util.TimeZone;
import org.json.JSONObject;

public final class ReminderNotification {
    private static final String CHANNEL = "reviews";
    private static final int ID = 731;

    static boolean permissionRequired(Context context) {
        return Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED;
    }

    private static boolean channelBlocked(NotificationManager manager) {
        if (Build.VERSION.SDK_INT < 26) return false;
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }

    static boolean allowed(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        return !permissionRequired(context) && manager.areNotificationsEnabled() && !channelBlocked(manager);
    }

    static Intent settings(Context context) {
        if (Build.VERSION.SDK_INT < 26) {
            return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + context.getPackageName()));
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager.areNotificationsEnabled() && manager.getNotificationChannel(CHANNEL) != null) {
            return new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName())
                .putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL);
        }
        return new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
    }

    // Android 7 ignores NotificationCompat.setTimeoutAfter. Clear it without waking the device.
    public static final class Expire extends BroadcastReceiver {
        @Override public void onReceive(Context context, Intent intent) { cancel(context); }
    }

    static void cancel(Context context) {
        context.getSystemService(NotificationManager.class).cancel(ID);
    }

    private final Context context;
    private final JSONObject labels;

    ReminderNotification(Context context, String language) throws Exception {
        this.context = context;
        // Only packaged catalogs supply notification copy, never server or card text.
        if (!language.matches("[a-z]{2}(-[A-Z]{2})?")) throw new IllegalArgumentException();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
            context.getAssets().open("public/locales/" + language + ".json"), StandardCharsets.UTF_8))) {
            labels = new JSONObject(reader.lines().collect(Collectors.joining()));
        }
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, labels.getString("reminder.channel"),
                NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            channel.setSound(null, null);
            channel.enableVibration(false);
            context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }

    private PendingIntent open(String path) {
        Uri uri = Uri.parse("https://" + context.getString(R.string.app_link_host) + path);
        Intent intent = new Intent(Intent.ACTION_VIEW, uri, context, MainActivity.class);
        return PendingIntent.getActivity(context, ID, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    void show(int count, String study) throws Exception {
        if (count < 1) return;
        String title = labels.getString("reminder.reviewTitle");
        String body = labels.getString("reminder.count").replace("{count}", String.valueOf(count));
        long now = System.currentTimeMillis();
        long lifetime = ReminderSchedule.lifetime(now, TimeZone.getDefault());
        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_reminder)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentTitle(title).setContentText(body)
            .setContentIntent(open(AccountApi.studyPath("/practice?tab=review&from=reminder", study)))
            .addAction(R.drawable.ic_reminder, labels.getString("nav.settings"), open("/settings?section=notifications"))
            .setAutoCancel(true).setOnlyAlertOnce(true).setTimeoutAfter(lifetime);
        if (!allowed(context)) return;
        context.getSystemService(NotificationManager.class).notify(ID, notification.build());
        if (Build.VERSION.SDK_INT < 26) {
            PendingIntent expire = PendingIntent.getBroadcast(context, ID,
                new Intent(context, Expire.class), PendingIntent.FLAG_IMMUTABLE);
            context.getSystemService(AlarmManager.class).set(AlarmManager.RTC, now + lifetime, expire);
        }
    }
}
