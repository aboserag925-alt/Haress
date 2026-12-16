package com.horass96.haress;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Rings the adhan when a scheduled prayer alarm fires, then refills the schedule.
 *
 * Runs from an alarm broadcast, so it works with the app closed and offline. The sound
 * itself comes from {@link AdhanPlayerService}, which plays the recording on the alarm
 * stream; the notification is the fallback when the system refuses that start.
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
            if (AdhanSubscription.isEnabled(context)) {
                String name = key == null ? null : context.getString(AdhanTimes.labelFor(key));
                // The adhan is the user's chosen alarm, so it plays even when the user
                // blocked the app's notifications: the sound does not need that permission.
                AdhanPlayerService.play(context, name);
            }
            AdhanScheduler.schedule(context);
        } else if (AdhanScheduler.ACTION_RESCHEDULE.equals(action)) {
            AdhanScheduler.schedule(context);
        }
    }
}
