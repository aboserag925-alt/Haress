package com.horass96.haress;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Rebuilds the adhan schedule after a restart or a clock change, and picks up a new
 * approximate place when the app is reinstalled or the phone reboots.
 */
public class AdhanBootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) {
            return;
        }
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            AdhanLocation.refresh(context);
        }
        AdhanScheduler.schedule(context);
    }
}
