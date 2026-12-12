package com.horass96.haress;

import android.content.Intent;
import android.os.Bundle;

import com.google.androidbrowserhelper.trusted.LauncherActivity;

/**
 * Trusted Web Activity launcher: opens https://play.horrass96.com/v3/ full screen,
 * without browser chrome, once Digital Asset Links verification succeeds.
 *
 * On the very first launch the native adhan screen opens once instead, so the
 * user can turn adhan notifications on before the web app appears.
 */
public class MainActivity extends LauncherActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        if (AdhanSubscription.takeOnboarding(this)) {
            startActivity(new Intent(this, AdhanSettingsActivity.class));
            finish();
            return;
        }
        super.onCreate(savedInstanceState);
    }
}
