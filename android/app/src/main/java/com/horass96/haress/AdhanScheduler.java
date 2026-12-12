package com.horass96.haress;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import java.util.Calendar;
import java.util.Map;

/**
 * Schedules the five daily adhan alarms on the device.
 *
 * Alarms are set for the next few days from times computed locally, so they ring
 * offline and need no server. Whenever the window can move (a prayer just rang, the
 * app started, the place or the clock changed) {@link #schedule(Context)} rebuilds it.
 */
final class AdhanScheduler {

    static final String ACTION_ADHAN = "com.horass96.haress.action.ADHAN";
    static final String ACTION_RESCHEDULE = "com.horass96.haress.action.RESCHEDULE";
    static final String EXTRA_PRAYER = "prayer";

    /** How many days ahead stay armed, so a phone that stays off a while still rings. */
    private static final int DAYS_AHEAD = 3;
    private static final int RESCHEDULE_REQUEST = 9000;
    private static final int MINUTE_MS = 60 * 1000;

    private AdhanScheduler() {
    }

    static void schedule(Context context) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null) {
            return;
        }
        cancelAll(context);
        if (!AdhanSubscription.isEnabled(context)) {
            return;
        }

        boolean exact = exactAllowed(context);
        long now = System.currentTimeMillis();
        Calendar day = Calendar.getInstance();
        for (int offset = 0; offset < DAYS_AHEAD; offset++) {
            Map<String, Long> times = AdhanTimes.forDay(day,
                    AdhanSubscription.latitude(context), AdhanSubscription.longitude(context),
                    AdhanSubscription.timezone(context), AdhanSubscription.hanafi(context));
            for (int index = 0; index < AdhanTimes.KEYS.length; index++) {
                String key = AdhanTimes.KEYS[index];
                Long at = times.get(key);
                if (at == null || at <= now) {
                    continue;
                }
                set(alarms, alarmIntent(context, offset * 10 + index, key), at, exact);
            }
            day.add(Calendar.DAY_OF_YEAR, 1);
        }

        // One extra alarm just after midnight keeps the window full without waking the app.
        Calendar refresh = Calendar.getInstance();
        refresh.add(Calendar.DAY_OF_YEAR, 1);
        refresh.set(Calendar.HOUR_OF_DAY, 0);
        refresh.set(Calendar.MINUTE, 5);
        refresh.set(Calendar.SECOND, 0);
        refresh.set(Calendar.MILLISECOND, 0);
        set(alarms, rescheduleIntent(context), refresh.getTimeInMillis(), exact);
    }

    static void cancelAll(Context context) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null) {
            return;
        }
        for (int offset = 0; offset < DAYS_AHEAD; offset++) {
            for (int index = 0; index < AdhanTimes.KEYS.length; index++) {
                alarms.cancel(alarmIntent(context, offset * 10 + index, AdhanTimes.KEYS[index]));
            }
        }
        alarms.cancel(rescheduleIntent(context));
    }

    /** True when the system will let the app fire at the exact minute. */
    static boolean exactAllowed(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return true;
        }
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        return alarms != null && alarms.canScheduleExactAlarms();
    }

    private static void set(AlarmManager alarms, PendingIntent intent, long at, boolean exact) {
        if (at <= System.currentTimeMillis()) {
            return;
        }
        if (exact && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            // No exact-alarm permission: the system may move the alarm by a few minutes,
            // which is better than no adhan at all.
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent);
        } else {
            alarms.setExact(AlarmManager.RTC_WAKEUP, at, intent);
        }
    }

    private static PendingIntent alarmIntent(Context context, int requestCode, String prayer) {
        Intent intent = new Intent(context, AdhanAlarmReceiver.class)
                .setAction(ACTION_ADHAN)
                .putExtra(EXTRA_PRAYER, prayer);
        return PendingIntent.getBroadcast(context, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent rescheduleIntent(Context context) {
        Intent intent = new Intent(context, AdhanAlarmReceiver.class).setAction(ACTION_RESCHEDULE);
        return PendingIntent.getBroadcast(context, RESCHEDULE_REQUEST, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Minutes until the next scheduled prayer, or -1 when nothing is armed. */
    static long minutesUntilNext(Context context) {
        if (!AdhanSubscription.isEnabled(context)) {
            return -1;
        }
        long now = System.currentTimeMillis();
        long best = Long.MAX_VALUE;
        Calendar day = Calendar.getInstance();
        for (int offset = 0; offset < DAYS_AHEAD; offset++) {
            Map<String, Long> times = AdhanTimes.forDay(day,
                    AdhanSubscription.latitude(context), AdhanSubscription.longitude(context),
                    AdhanSubscription.timezone(context), AdhanSubscription.hanafi(context));
            for (String key : AdhanTimes.KEYS) {
                Long at = times.get(key);
                if (at != null && at > now && at < best) {
                    best = at;
                }
            }
            day.add(Calendar.DAY_OF_YEAR, 1);
        }
        if (best == Long.MAX_VALUE) {
            return -1;
        }
        return Math.max(1, (best - now) / MINUTE_MS);
    }
}
