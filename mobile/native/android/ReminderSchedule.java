package online.unmumble.app;

import java.util.Calendar;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.TimeUnit;

// Calendar works on API 24. Always rebuild the local time, including after a DST change.
final class ReminderSchedule {
    static final int DEFAULT_MINUTE = 19 * 60;
    static final long WINDOW = TimeUnit.HOURS.toMillis(1);
    private final int minute;
    private final TimeZone zone;

    ReminderSchedule(int minute, TimeZone zone) {
        if (minute < 0 || minute >= 1440) throw new IllegalArgumentException("Invalid reminder time");
        this.minute = minute;
        this.zone = zone;
    }

    private Calendar local(long timestamp) {
        Calendar date = Calendar.getInstance(zone, Locale.ROOT);
        date.setTimeInMillis(timestamp);
        return date;
    }

    int day(long timestamp) {
        Calendar date = local(timestamp);
        return date.get(Calendar.YEAR) * 1000 + date.get(Calendar.DAY_OF_YEAR);
    }

    private boolean matches(Calendar date) {
        return date.get(Calendar.HOUR_OF_DAY) * 60 + date.get(Calendar.MINUTE) == minute;
    }

    long next(long now) {
        Calendar date = local(now);
        for (;;) {
            date.set(Calendar.HOUR_OF_DAY, minute / 60);
            date.set(Calendar.MINUTE, minute % 60);
            date.set(Calendar.SECOND, 0);
            date.set(Calendar.MILLISECOND, 0);
            // Skip a nonexistent spring-forward time instead of sending at a different hour.
            if (date.getTimeInMillis() > now && matches(date)) return date.getTimeInMillis();
            date.add(Calendar.DAY_OF_MONTH, 1);
        }
    }

    static long lifetime(long now, TimeZone zone) {
        Calendar midnight = Calendar.getInstance(zone, Locale.ROOT);
        midnight.setTimeInMillis(now);
        midnight.add(Calendar.DAY_OF_MONTH, 1);
        midnight.set(Calendar.HOUR_OF_DAY, 0);
        midnight.set(Calendar.MINUTE, 0);
        midnight.set(Calendar.SECOND, 0);
        midnight.set(Calendar.MILLISECOND, 0);
        return Math.min(2 * WINDOW, midnight.getTimeInMillis() - now);
    }

    boolean canPost(long slot, long now, int lastDay) {
        return now >= slot && now - slot < WINDOW && matches(local(slot))
            && day(slot) == day(now) && day(now) > lastDay;
    }
}
