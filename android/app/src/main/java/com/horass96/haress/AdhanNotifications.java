package com.horass96.haress;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;

/**
 * Owns the notification channels and the adhan notification.
 *
 * The adhan notification plays res/raw/adhan.mp3 as the channel sound, so the full
 * recording starts even when the app is closed and needs no background service.
 */
final class AdhanNotifications {

    /** Versioned id: Android keeps a channel's sound forever, so a new sound needs a new id. */
    static final String CHANNEL_ADHAN = "adhan_v1";
    static final String CHANNEL_UPDATES = "haress_updates";

    private static final int ID_ADHAN = 1001;

    private AdhanNotifications() {
    }

    static Uri adhanSoundUri(Context context) {
        return Uri.parse("android.resource://" + context.getPackageName() + "/" + R.raw.adhan);
    }

    private static AudioAttributes alarmAttributes() {
        return new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
    }

    static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) {
            return;
        }

        NotificationChannel adhan = new NotificationChannel(CHANNEL_ADHAN,
                context.getString(R.string.channel_adhan), NotificationManager.IMPORTANCE_HIGH);
        adhan.setDescription(context.getString(R.string.channel_adhan_description));
        adhan.setSound(adhanSoundUri(context), alarmAttributes());
        adhan.enableVibration(true);
        manager.createNotificationChannel(adhan);

        NotificationChannel updates = new NotificationChannel(CHANNEL_UPDATES,
                context.getString(R.string.channel_updates), NotificationManager.IMPORTANCE_DEFAULT);
        updates.setDescription(context.getString(R.string.channel_updates_description));
        manager.createNotificationChannel(updates);
    }

    static void showAdhan(Context context, String prayerName) {
        ensureChannels(context);
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            return;
        }

        String body = prayerName == null || prayerName.trim().isEmpty()
                ? context.getString(R.string.adhan_body)
                : context.getString(R.string.adhan_body_named, prayerName.trim());

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, CHANNEL_ADHAN)
                : new Notification.Builder(context);
        builder.setContentTitle(context.getString(R.string.adhan_title))
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setSmallIcon(R.drawable.ic_adhan)
                .setContentIntent(openApp(context))
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_ALARM)
                .setVisibility(Notification.VISIBILITY_PUBLIC);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setPriority(Notification.PRIORITY_HIGH);
            builder.setSound(adhanSoundUri(context), alarmAttributes());
            builder.setVibrate(new long[]{0, 700, 400, 700});
        }
        manager.notify(ID_ADHAN, builder.build());
    }

    static void cancel(Context context) {
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            manager.cancel(ID_ADHAN);
        }
    }

    private static PendingIntent openApp(Context context) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(context, 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
