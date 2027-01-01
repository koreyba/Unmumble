package online.unmumble.app;

import static org.junit.Assert.*;
import java.time.Instant;
import java.util.TimeZone;
import org.junit.Test;

public class ReminderScheduleTest {
    private static long at(String time) {
        return Instant.parse(time).toEpochMilli();
    }

    private static ReminderSchedule schedule(int hour, int minute, String zone) {
        return new ReminderSchedule(hour * 60 + minute, TimeZone.getTimeZone(zone));
    }

    @Test public void nextIsStrictlyFutureInTheSelectedLocalMinute() {
        ReminderSchedule reminder = schedule(8, 7, "Asia/Kathmandu");
        long slot = at("2027-01-01T02:22:00Z");
        assertEquals(slot, reminder.next(slot - 1));
        assertEquals(at("2027-01-02T02:22:00Z"), reminder.next(slot));
    }

    @Test public void skipsMissedWindowsAndNeverCarriesYesterdayIntoToday() {
        ReminderSchedule reminder = schedule(19, 0, "UTC");
        long slot = at("2027-01-01T19:00:00Z");
        assertFalse(reminder.canPost(slot, slot - 1, -1));
        assertTrue(reminder.canPost(slot, slot + 3599999, -1));
        assertFalse(reminder.canPost(slot, slot + 3600000, -1));
        assertFalse(schedule(23, 55, "UTC").canPost(
            at("2027-01-01T23:55:00Z"), at("2027-01-02T00:01:00Z"), -1));
    }

    @Test public void changingTimeDoesNotRepeatAnAlertOrUseAnOldSlot() {
        ReminderSchedule reminder = schedule(20, 0, "UTC");
        long earlier = at("2027-01-01T19:00:00Z");
        long later = reminder.next(earlier);
        assertFalse(reminder.canPost(earlier, earlier, -1));
        assertFalse(reminder.canPost(later, later, reminder.day(earlier)));
        assertTrue(reminder.canPost(reminder.next(later), reminder.next(later), reminder.day(later)));
        assertFalse(schedule(20, 0, "Europe/Zagreb").canPost(later, later, -1));
    }

    @Test public void daylightSavingSkipsTheMissingMinuteAndDoesNotDuplicateTheRepeatedHour() {
        ReminderSchedule reminder = schedule(2, 30, "Europe/Zagreb");
        assertEquals(at("2027-03-29T00:30:00Z"), reminder.next(at("2027-03-27T10:00:00Z")));
        long first = at("2027-10-31T00:30:00Z");
        long second = at("2027-10-31T01:30:00Z");
        assertFalse(reminder.canPost(second, second, reminder.day(first)));
        assertEquals(at("2027-11-01T01:30:00Z"), reminder.next(second));
    }

    @Test public void expiryRespectsLocalMidnight() {
        assertEquals(2 * ReminderSchedule.WINDOW, ReminderSchedule.lifetime(
            at("2027-01-01T10:00:00Z"), TimeZone.getTimeZone("UTC")));
        assertEquals(600000L, ReminderSchedule.lifetime(
            at("2027-01-01T22:50:00Z"), TimeZone.getTimeZone("Europe/Zagreb")));
    }

    @Test public void goingBackAcrossMidnightDoesNotResetTheLimit() {
        ReminderSchedule reminder = schedule(19, 0, "UTC");
        long yesterday = at("2027-01-01T19:00:00Z");
        long today = reminder.next(yesterday);
        assertFalse(reminder.canPost(yesterday, yesterday, reminder.day(today)));
    }

    @Test(expected = IllegalArgumentException.class) public void rejectsInvalidMinutes() {
        schedule(24, 0, "UTC");
    }
}
