package com.horass96.haress;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

/**
 * The one native screen of the app: turn adhan notifications on or off.
 *
 * Opened on first launch, from the launcher shortcut, or from the site through
 * the haress://adhan link. Turning the switch on asks for the notification
 * permission (and, on Android 12+, the exact-alarm permission) and arms the five
 * daily alarms on the device; turning it off cancels them and clears any adhan
 * notification that is still showing.
 */
public class AdhanSettingsActivity extends Activity {

    private static final int REQUEST_NOTIFICATIONS = 41;

    private Switch toggle;
    private TextView status;
    private TextView placeLine;
    private Button openSystemSettings;
    private Button allowExactAlarms;
    private boolean updating;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(buildLayout());

        toggle.setOnCheckedChangeListener((button, checked) -> onToggle(checked));
        openSystemSettings.setOnClickListener(view -> openNotificationSettings());
        allowExactAlarms.setOnClickListener(view -> requestExactAlarms());
    }

    @Override
    protected void onResume() {
        super.onResume();
        refresh();
    }

    /** Back goes to the app, so the first-launch screen never looks like a dead end. */
    @Override
    public void onBackPressed() {
        openApp();
    }

    private void onToggle(boolean checked) {
        if (updating) {
            return;
        }
        if (checked && !AdhanSubscription.notificationsAllowed(this)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},
                        REQUEST_NOTIFICATIONS);
                return;
            }
            refresh();
            return;
        }
        AdhanSubscription.apply(this, checked);
        if (!checked) {
            AdhanNotifications.cancel(this);
        } else {
            AdhanLocation.refresh(this);
        }
        refresh();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode != REQUEST_NOTIFICATIONS) {
            return;
        }
        boolean granted = grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (granted && !AdhanSubscription.isEnabled(this)) {
            AdhanSubscription.apply(this, true);
            AdhanLocation.refresh(this);
        }
        refresh();
    }

    private void refresh() {
        boolean allowed = AdhanSubscription.notificationsAllowed(this);
        boolean enabled = AdhanSubscription.isEnabled(this);
        boolean exact = AdhanScheduler.exactAllowed(this);

        updating = true;
        toggle.setEnabled(true);
        toggle.setChecked(enabled);
        updating = false;

        String place = AdhanSubscription.place(this);
        placeLine.setText(place == null || place.isEmpty()
                ? getString(R.string.adhan_place_unknown)
                : getString(R.string.adhan_place_known, place));

        if (!enabled) {
            status.setText(R.string.adhan_status_off);
        } else if (!allowed) {
            status.setText(R.string.adhan_status_blocked);
        } else {
            long minutes = AdhanScheduler.minutesUntilNext(this);
            status.setText(minutes > 0
                    ? getString(R.string.adhan_status_on, minutes)
                    : getString(R.string.adhan_status_on_soon));
        }
        openSystemSettings.setVisibility(enabled && !allowed ? View.VISIBLE : View.GONE);
        allowExactAlarms.setVisibility(enabled && !exact ? View.VISIBLE : View.GONE);
    }

    private void openNotificationSettings() {
        Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(intent);
    }

    /** Android 12+ keeps exact alarms behind a per-app permission. */
    private void requestExactAlarms() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return;
        }
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                    android.net.Uri.parse("package:" + getPackageName())));
        } catch (Exception error) {
            openNotificationSettings();
        }
    }

    private void openApp() {
        startActivity(new Intent(this, MainActivity.class));
        finish();
    }

    /**
     * Plays the recording the same way a prayer does. The sound does not need the
     * notification permission, so the test plays even while the prompt is up.
     */
    private void tryAdhan() {
        if (!AdhanSubscription.notificationsAllowed(this)
                && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},
                    REQUEST_NOTIFICATIONS);
        }
        playTestAdhan();
    }

    private void playTestAdhan() {
        AdhanPlayerService.play(this, getString(R.string.prayer_sample));
    }

    private void stopAdhan() {
        AdhanPlayerService.stop(this);
        AdhanNotifications.cancel(this);
    }

    private int dp(int value) {
        return Math.round(getResources().getDisplayMetrics().density * value);
    }

    private TextView label(int textRes, float sizeSp, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(textRes);
        view.setTextSize(sizeSp);
        view.setTextColor(color);
        view.setGravity(Gravity.START);
        view.setTextAlignment(View.TEXT_ALIGNMENT_VIEW_START);
        view.setLineSpacing(dp(4), 1f);
        if (bold) {
            view.setTypeface(view.getTypeface(), Typeface.BOLD);
        }
        return view;
    }

    private Button action(int textRes, boolean primary, View.OnClickListener listener) {
        Button button = new Button(this);
        button.setText(textRes);
        button.setAllCaps(false);
        button.setTextSize(16f);
        if (primary) {
            button.setTextColor(0xFFFFFFFF);
            button.setBackgroundColor(0xFF08251A);
        }
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(12);
        button.setLayoutParams(params);
        button.setOnClickListener(listener);
        return button;
    }

    private View buildLayout() {
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setLayoutDirection(View.LAYOUT_DIRECTION_LOCALE);
        content.setPadding(dp(20), dp(28), dp(20), dp(28));
        content.setBackgroundColor(0xFFFDFCF8);

        content.addView(label(R.string.adhan_settings_title, 24f, 0xFF08251A, true));

        TextView intro = label(R.string.adhan_settings_intro, 15f, 0xFF3B4A42, false);
        intro.setPadding(0, dp(10), 0, dp(18));
        content.addView(intro);

        toggle = new Switch(this);
        toggle.setText(R.string.adhan_toggle_label);
        toggle.setTextSize(17f);
        toggle.setTextColor(0xFF08251A);
        toggle.setPadding(0, dp(12), 0, dp(12));
        content.addView(toggle);

        status = label(R.string.adhan_status_off, 14f, 0xFF5B6B62, false);
        status.setPadding(0, dp(4), 0, dp(6));
        content.addView(status);

        placeLine = label(R.string.adhan_place_unknown, 13f, 0xFF6B7B72, false);
        placeLine.setPadding(0, 0, 0, dp(12));
        content.addView(placeLine);

        allowExactAlarms = action(R.string.adhan_allow_exact, false, view -> requestExactAlarms());
        allowExactAlarms.setVisibility(View.GONE);
        content.addView(allowExactAlarms);

        openSystemSettings = action(R.string.adhan_open_settings, false,
                view -> openNotificationSettings());
        openSystemSettings.setVisibility(View.GONE);
        content.addView(openSystemSettings);

        TextView volumeNote = label(R.string.adhan_volume_note, 13f, 0xFF6B7B72, false);
        volumeNote.setPadding(0, dp(10), 0, dp(2));
        content.addView(volumeNote);

        content.addView(action(R.string.adhan_test, false, view -> tryAdhan()));
        content.addView(action(R.string.adhan_stop, false, view -> stopAdhan()));
        content.addView(action(R.string.adhan_open_app, true, view -> openApp()));

        TextView privacy = label(R.string.adhan_privacy_note, 13f, 0xFF6B7B72, false);
        privacy.setPadding(0, dp(24), 0, dp(6));
        content.addView(privacy);

        content.addView(label(R.string.adhan_sound_credit, 12f, 0xFF8A968F, false));

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(0xFFFDFCF8);
        scroll.addView(content, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return scroll;
    }
}
