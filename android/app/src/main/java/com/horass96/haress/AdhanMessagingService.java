package com.horass96.haress;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/**
 * Receives adhan pushes and shows the notification that plays the full adhan recording.
 *
 * Send the message as data-only with {@code type=adhan} (and optionally
 * {@code prayer=<name>}) so this runs in the background too. A notification-type
 * message sent to the "adhan_v1" channel also plays the sound, handled by the system.
 */
public class AdhanMessagingService extends FirebaseMessagingService {

    private static final String TYPE_ADHAN = "adhan";

    @Override
    public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        String type = data.get("type");
        boolean isAdhan = type == null || type.trim().isEmpty()
                ? message.getNotification() != null
                : TYPE_ADHAN.equalsIgnoreCase(type.trim());
        if (!isAdhan) {
            return;
        }
        AdhanNotifications.showAdhan(this, data.get("prayer"));
    }

    @Override
    public void onNewToken(String token) {
        // Topic subscriptions survive token rotation; the saved choice is re-sent on app start.
    }
}
