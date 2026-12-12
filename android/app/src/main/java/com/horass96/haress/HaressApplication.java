package com.horass96.haress;

import android.app.Application;

/**
 * Application entry point. Notification channels are created here so the adhan
 * notification always finds its channel, and the saved schedule is re-armed on
 * every start in case the system dropped an alarm.
 */
public class HaressApplication extends Application {

    @Override
    public void onCreate() {
        super.onCreate();
        AdhanNotifications.ensureChannels(this);
        AdhanLocation.refresh(this);
        AdhanSubscription.sync(this);
    }
}
