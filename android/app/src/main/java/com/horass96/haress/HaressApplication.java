package com.horass96.haress;

import android.app.Application;

/**
 * Application entry point. Notification channels are created here so the adhan
 * notification always finds its channel, even when it arrives before any screen opens.
 */
public class HaressApplication extends Application {

    @Override
    public void onCreate() {
        super.onCreate();
        AdhanNotifications.ensureChannels(this);
        AdhanSubscription.sync(this);
    }
}
