package com.horass96.haress;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.content.res.AssetFileDescriptor;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

/**
 * Plays the whole adhan recording on the alarm stream.
 *
 * A notification channel sound is played by the notification stream, and many phone
 * makers cut a long sound short. An alarm-stream {@link MediaPlayer} inside a
 * foreground service keeps playing the full recording, stays loud while the ringer is
 * on silent or vibrate (the alarm stream is separate from the ringer), and gives the
 * user a stop button in the notification.
 *
 * Started from {@link AdhanAlarmReceiver} when a prayer alarm fires; if the system
 * refuses a background start, {@link #play} falls back to the channel notification.
 */
public class AdhanPlayerService extends Service {

    static final String ACTION_PLAY = "com.horass96.haress.action.PLAY_ADHAN";
    static final String ACTION_STOP = "com.horass96.haress.action.STOP_ADHAN";
    static final String EXTRA_PRAYER = "prayer";

    private static final int NOTIFICATION_ID = 1002;
    /** Nothing legitimately rings longer than this; a stuck player must not keep the phone awake. */
    private static final long MAX_PLAY_MS = 10 * 60 * 1000L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private MediaPlayer player;
    private PowerManager.WakeLock wakeLock;

    /** Starts the adhan; falls back to the notification sound when the system refuses. */
    static void play(Context context, String prayerName) {
        Intent intent = new Intent(context, AdhanPlayerService.class)
                .setAction(ACTION_PLAY)
                .putExtra(EXTRA_PRAYER, prayerName);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
        } catch (Exception refused) {
            AdhanNotifications.showAdhan(context, prayerName);
        }
    }

    static void stop(Context context) {
        try {
            context.stopService(new Intent(context, AdhanPlayerService.class));
        } catch (Exception ignored) {
            // The service was not running.
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!AdhanSubscription.isEnabled(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String prayer = intent == null ? null : intent.getStringExtra(EXTRA_PRAYER);
        startInForeground(prayer);
        startPlayback();
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        releasePlayer();
        releaseWakeLock();
        super.onDestroy();
    }

    private void startInForeground(String prayerName) {
        Notification notification = AdhanNotifications.buildPlaybackNotification(this, prayerName);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void startPlayback() {
        if (player != null) {
            return;
        }
        acquireWakeLock();
        try {
            MediaPlayer created = new MediaPlayer();
            created.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build());
            AssetFileDescriptor sound = getResources().openRawResourceFd(R.raw.adhan);
            try {
                created.setDataSource(sound.getFileDescriptor(), sound.getStartOffset(),
                        sound.getLength());
            } finally {
                sound.close();
            }
            created.setOnCompletionListener(done -> stopSelf());
            created.setOnErrorListener((failed, what, extra) -> {
                stopSelf();
                return true;
            });
            created.prepare();
            created.setVolume(1f, 1f);
            created.start();
            player = created;
            handler.postDelayed(this::stopSelf, MAX_PLAY_MS);
        } catch (Exception error) {
            // A broken player must still leave the user with the notification sound.
            stopSelf();
            AdhanNotifications.showAdhan(this, null);
        }
    }

    private void acquireWakeLock() {
        PowerManager manager = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (manager == null) {
            return;
        }
        wakeLock = manager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "haress:adhan");
        wakeLock.acquire(MAX_PLAY_MS);
    }

    private void releasePlayer() {
        if (player == null) {
            return;
        }
        try {
            if (player.isPlaying()) {
                player.stop();
            }
        } catch (Exception ignored) {
            // Already stopped by the system.
        }
        try {
            player.release();
        } catch (Exception ignored) {
            // Nothing to release.
        }
        player = null;
    }

    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
        wakeLock = null;
    }

    /** Stop button for the playback notification; the alarm keeps its own notification. */
    static PendingIntent stopIntent(Context context) {
        Intent intent = new Intent(context, AdhanPlayerService.class).setAction(ACTION_STOP);
        return PendingIntent.getService(context, 2, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
