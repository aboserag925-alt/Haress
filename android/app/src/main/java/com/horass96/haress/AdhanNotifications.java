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
 * Owns the notification channels and the adhan notifications.
 *
 * The adhan itself is played by {@link AdhanPlayerService} on the alarm stream, so the
 * notification that goes with it sits on a silent channel: the recording must not start
 * twice. The {@code adhan_v1} channel keeps the recording as its sound for the fallback
 * path, when the system refuses to start the playback service in the background.
 */
final class AdhanNotifications {

    /** Versioned id: Android keeps a channel's sound forever, so a new sound needs a new id. */
    static final String CHANNEL_ADHAN = "adhan_v1";
    /** Silent channel for the playback service notification and its stop button. */
    static final String CHANNEL_PLAYBACK = "adhan_playback";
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

        // The playback notification is a control surface, not a sound: no sound, no badge.
        NotificationChannel playback = new NotificationChannel(CHANNEL_PLAYBACK,
                context.getString(R.string.channel_adhan_playback),
                NotificationManager.IMPORTANCE_LOW);
        playback.setDescription(context.getString(R.string.channel_adhan_playback_description));
        playback.setSound(null, null);
        playback.setShowBadge(false);
        manager.createNotificationChannel(playback);

        NotificationChannel updates = new NotificationChannel(CHANNEL_UPDATES,
                context.getString(R.string.channel_updates), NotificationManager.IMPORTANCE_DEFAULT);
        updates.setDescription(context.getString(R.string.channel_updates_description));
        manager.createNotificationChannel(updates);
    }

    /** The notification shown while {@link AdhanPlayerService} plays the adhan. */
    static Notification buildPlaybackNotification(Context context, String prayerName) {
        ensureChannels(context);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, CHANNEL_PLAYBACK)
                : new Notification.Builder(context);
        builder.setContentTitle(context.getString(R.string.adhan_title))
                .setContentText(body(context, prayerName))
                .setStyle(new Notification.BigTextStyle().bigText(body(context, prayerName)))
                .setSmallIcon(R.drawable.ic_adhan)
                .setContentIntent(openApp(context))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setAutoCancel(false)
                .setCategory(Notification.CATEGORY_ALARM)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .addAction(0, context.getString(R.string.adhan_stop),
                        AdhanPlayerService.stopIntent(context));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        }
        return builder.build();
    }

    /** Fallback adhan notification whose channel sound carries the recording. */
    static void showAdhan(Context context, String prayerName) {
        ensureChannels(context);
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            return;
        }

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, CHANNEL_ADHAN)
                : new Notification.Builder(context);
        builder.setContentTitle(context.getString(R.string.adhan_title))
                .setContentText(body(context, prayerName))
                .setStyle(new Notification.BigTextStyle().bigText(body(context, prayerName)))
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

    private static String body(Context context, String prayerName) {
        if (prayerName == null || prayerName.trim().isEmpty()) {
            return context.getString(R.string.adhan_body);
        }
        return context.getString(R.string.adhan_body_named, prayerName.trim());
    }

    private static PendingIntent openApp(Context context) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(context, 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
