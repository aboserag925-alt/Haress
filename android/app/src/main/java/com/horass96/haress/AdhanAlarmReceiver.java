package com.horass96.haress;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Rings the adhan when a scheduled prayer alarm fires, then refills the schedule.
 *
 * Runs from an alarm broadcast, so it works with the app closed and offline.
 */
public class AdhanAlarmReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) {
            return;
        }
        String action = intent.getAction();
        if (AdhanScheduler.ACTION_ADHAN.equals(action)) {
            String key = intent.getStringExtra(AdhanScheduler.EXTRA_PRAYER);
            if (AdhanSubscription.isEnabled(context) && AdhanSubscription.notificationsAllowed(context)) {
                String name = key == null ? null : context.getString(AdhanTimes.labelFor(key));
                AdhanNotifications.showAdhan(context, name);
            }
            AdhanScheduler.schedule(context);
        } else if (AdhanScheduler.ACTION_RESCHEDULE.equals(action)) {
            AdhanScheduler.schedule(context);
        }
    }
}
