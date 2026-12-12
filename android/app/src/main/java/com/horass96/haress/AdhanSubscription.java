package com.horass96.haress;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

/**
 * The saved adhan settings: on or off, and the approximate place the times are
 * computed for. Everything stays on the device; nothing is uploaded.
 */
final class AdhanSubscription {

    static final double CAIRO_LATITUDE = 30.0444;
    static final double CAIRO_LONGITUDE = 31.2357;
    static final String CAIRO_TIMEZONE = "Africa/Cairo";

    private static final String PREFS = "haress_adhan";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_ONBOARDED = "onboarded";
    private static final String KEY_LATITUDE = "latitude";
    private static final String KEY_LONGITUDE = "longitude";
    private static final String KEY_TIMEZONE = "timezone";
    private static final String KEY_PLACE = "place";
    private static final String KEY_HANAFI = "hanafi";

    private AdhanSubscription() {
    }

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean isEnabled(Context context) {
        return prefs(context).getBoolean(KEY_ENABLED, false);
    }

    static boolean notificationsAllowed(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        return manager == null || manager.areNotificationsEnabled();
    }

    /** First launch only: the adhan screen opens once so the user can turn it on. */
    static boolean takeOnboarding(Context context) {
        SharedPreferences prefs = prefs(context);
        if (prefs.getBoolean(KEY_ONBOARDED, false)) {
            return false;
        }
        prefs.edit().putBoolean(KEY_ONBOARDED, true).apply();
        return true;
    }

    /** Turns the alarms on or off and arms them straight away. */
    static void apply(Context context, boolean enabled) {
        prefs(context).edit().putBoolean(KEY_ENABLED, enabled).apply();
        if (enabled) {
            AdhanScheduler.schedule(context);
        } else {
            AdhanScheduler.cancelAll(context);
        }
    }

    /** Re-arms the saved choice after a restart or a reinstall. */
    static void sync(Context context) {
        if (isEnabled(context)) {
            AdhanScheduler.schedule(context);
        }
    }

    static double latitude(Context context) {
        return readDouble(context, KEY_LATITUDE, CAIRO_LATITUDE);
    }

    static double longitude(Context context) {
        return readDouble(context, KEY_LONGITUDE, CAIRO_LONGITUDE);
    }

    static String timezone(Context context) {
        String saved = prefs(context).getString(KEY_TIMEZONE, "");
        if (saved != null && !saved.isEmpty()) {
            return saved;
        }
        return java.util.TimeZone.getDefault().getID();
    }

    static String place(Context context) {
        return prefs(context).getString(KEY_PLACE, "");
    }

    static boolean hanafi(Context context) {
        return prefs(context).getBoolean(KEY_HANAFI, false);
    }

    /** Saves a new approximate place; true when it actually moved. */
    static boolean saveLocation(Context context, double latitude, double longitude,
                                String timezone, String place) {
        SharedPreferences prefs = prefs(context);
        double oldLatitude = readDouble(context, KEY_LATITUDE, CAIRO_LATITUDE);
        double oldLongitude = readDouble(context, KEY_LONGITUDE, CAIRO_LONGITUDE);
        String oldTimezone = prefs.getString(KEY_TIMEZONE, "");
        String oldPlace = prefs.getString(KEY_PLACE, "");
        boolean moved = Math.abs(oldLatitude - latitude) > 0.01
                || Math.abs(oldLongitude - longitude) > 0.01
                || !oldTimezone.equals(timezone)
                || !oldPlace.equals(place);
        prefs.edit()
                .putString(KEY_LATITUDE, Double.toString(latitude))
                .putString(KEY_LONGITUDE, Double.toString(longitude))
                .putString(KEY_TIMEZONE, timezone == null ? "" : timezone)
                .putString(KEY_PLACE, place == null ? "" : place)
                .apply();
        return moved;
    }

    private static double readDouble(Context context, String key, double fallback) {
        String raw = prefs(context).getString(key, null);
        if (raw == null) {
            return fallback;
        }
        try {
            return Double.parseDouble(raw);
        } catch (NumberFormatException error) {
            return fallback;
        }
    }
}
