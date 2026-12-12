package com.horass96.haress;

import android.content.Context;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Approximate place used for prayer times.
 *
 * The site asks the Worker (/api/visitor-location) for the visitor's approximate place;
 * the app asks the same endpoint so its times match the site, and keeps the answer on
 * the device so scheduling keeps working offline. No device location is requested.
 */
final class AdhanLocation {

    private static final String[] HOSTS = {"https://play.horrass96.com", "https://horrass96.com"};
    private static final String PATH = "/api/visitor-location";
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();

    private AdhanLocation() {
    }

    /** Asks the Worker for the approximate place and saves it; safe to call often. */
    static void refresh(final Context context) {
        final Context app = context.getApplicationContext();
        IO.execute(new Runnable() {
            @Override
            public void run() {
                for (String host : HOSTS) {
                    JSONObject json = fetch(host + PATH);
                    if (json == null) {
                        continue;
                    }
                    double latitude = json.optDouble("latitude", Double.NaN);
                    double longitude = json.optDouble("longitude", Double.NaN);
                    if (Double.isNaN(latitude) || Double.isNaN(longitude)
                            || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
                        continue;
                    }
                    String timezone = json.optString("timezone", "");
                    String city = json.optString("city", "");
                    String country = json.optString("country", "");
                    String label = city.isEmpty() ? country : (country.isEmpty() ? city : city + "، " + country);
                    boolean changed = AdhanSubscription.saveLocation(app, latitude, longitude, timezone, label);
                    if (changed) {
                        AdhanScheduler.schedule(app);
                    }
                    return;
                }
            }
        });
    }

    private static JSONObject fetch(String address) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(address).openConnection();
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(8000);
            connection.setRequestProperty("Accept", "application/json");
            connection.setUseCaches(false);
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) {
                return null;
            }
            InputStream stream = connection.getInputStream();
            StringBuilder body = new StringBuilder();
            BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8));
            String line;
            while ((line = reader.readLine()) != null) {
                body.append(line);
            }
            reader.close();
            return new JSONObject(body.toString());
        } catch (Exception error) {
            return null;
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }
}
