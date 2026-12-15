package com.horass96.haress;

import com.batoulapps.adhan.CalculationMethod;
import com.batoulapps.adhan.CalculationParameters;
import com.batoulapps.adhan.Coordinates;
import com.batoulapps.adhan.Madhab;
import com.batoulapps.adhan.PrayerTimes;
import com.batoulapps.adhan.data.DateComponents;

import java.util.Calendar;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Prayer times for one day, computed on the device.
 *
 * The site computes its times in the browser with the Adhan library; this uses the
 * Java port of the same library with the same method and madhab, so the app's alarms
 * land on the times the visitor sees on the site. Nothing is sent anywhere.
 */
final class AdhanTimes {

    /** The five prayers that ring. Sunrise is skipped on purpose. */
    static final String[] KEYS = {"fajr", "dhuhr", "asr", "maghrib", "isha"};

    private AdhanTimes() {
    }

    /**
     * Same rule the site uses: Egyptian angles for Cairo, Umm al-Qura for the Gulf,
     * Muslim World League everywhere else.
     */
    static CalculationMethod methodFor(String timezone) {
        if ("Africa/Cairo".equals(timezone)) {
            return CalculationMethod.EGYPTIAN;
        }
        if (timezone != null && timezone.matches("^Asia/(Riyadh|Makkah|Kuwait|Qatar|Bahrain)$")) {
            return CalculationMethod.UMM_AL_QURA;
        }
        return CalculationMethod.MUSLIM_WORLD_LEAGUE;
    }

    static CalculationParameters parametersFor(String timezone, boolean hanafi) {
        CalculationParameters parameters = methodFor(timezone).getParameters();
        parameters.madhab = hanafi ? Madhab.HANAFI : Madhab.SHAFI;
        return parameters;
    }

    /** Epoch millis for each of {@link #KEYS}, for the calendar day in {@code day}. */
    static Map<String, Long> forDay(Calendar day, double latitude, double longitude,
                                    String timezone, boolean hanafi) {
        DateComponents date = new DateComponents(
                day.get(Calendar.YEAR), day.get(Calendar.MONTH) + 1, day.get(Calendar.DAY_OF_MONTH));
        PrayerTimes times = new PrayerTimes(new Coordinates(latitude, longitude), date,
                parametersFor(timezone, hanafi));
        Map<String, Long> result = new LinkedHashMap<>();
        result.put(KEYS[0], times.fajr.getTime());
        result.put(KEYS[1], times.dhuhr.getTime());
        result.put(KEYS[2], times.asr.getTime());
        result.put(KEYS[3], times.maghrib.getTime());
        result.put(KEYS[4], times.isha.getTime());
        return result;
    }

    /** Localised prayer name for the notification body. */
    static int labelFor(String key) {
        if ("fajr".equals(key)) {
            return R.string.prayer_fajr;
        }
        if ("dhuhr".equals(key)) {
            return R.string.prayer_dhuhr;
        }
        if ("asr".equals(key)) {
            return R.string.prayer_asr;
        }
        if ("maghrib".equals(key)) {
            return R.string.prayer_maghrib;
        }
        return R.string.prayer_isha;
    }
}
