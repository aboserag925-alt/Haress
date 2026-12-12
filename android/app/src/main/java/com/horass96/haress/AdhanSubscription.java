package com.horass96.haress;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

/**
 * Adhan push opt-in: one Firebase Cloud Messaging topic, remembered on the device.
 * Nothing else about the user is collected or sent.
 */
final class AdhanSubscription {

    static final String TOPIC = "adhan";

    private static final String PREFS = "haress_adhan";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_ONBOARDED = "onboarded";

    private AdhanSubscription() {
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** True when the Firebase config file is part of this build. */
    static boolean pushConfigured(Context context) {
        return !FirebaseApp.getApps(context).isEmpty();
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

    /** First launch only: the adhan screen opens once so the user can opt in. */
    static boolean takeOnboarding(Context context) {
        SharedPreferences prefs = prefs(context);
        if (prefs.getBoolean(KEY_ONBOARDED, false)) {
            return false;
        }
        prefs.edit().putBoolean(KEY_ONBOARDED, true).apply();
        return true;
    }

    static void apply(Context context, boolean enabled) {
        prefs(context).edit().putBoolean(KEY_ENABLED, enabled).apply();
        if (!pushConfigured(context)) {
            return;
        }
        FirebaseMessaging messaging = FirebaseMessaging.getInstance();
        if (enabled) {
            messaging.subscribeToTopic(TOPIC);
        } else {
            messaging.unsubscribeFromTopic(TOPIC);
        }
    }

    /** Re-asserts the saved choice after a reinstall or a token refresh. */
    static void sync(Context context) {
        if (isEnabled(context) && pushConfigured(context)) {
            FirebaseMessaging.getInstance().subscribeToTopic(TOPIC);
        }
    }
}
