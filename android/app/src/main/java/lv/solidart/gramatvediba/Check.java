package lv.solidart.gramatvediba;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Notification;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Jautā serverim, vai jānofotografē odometrs, un ja jā, parāda paziņojumu. */
final class Check {
    static final String HOST = "https://rekini.solidartrekini.workers.dev/";
    static final String CH = "atgadinajumi";

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("gr", Context.MODE_PRIVATE); }

    /** @return servera atbilde (JSON) vai null, ja neizdevās. dry=true neskaita 2 h ierobežojumu. */
    static JSONObject ask(Context c, boolean dry) {
        String u = prefs(c).getString("url", "");
        if (u.isEmpty()) return null;
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                HttpURLConnection h = (HttpURLConnection) new URL(u + (u.contains("?") ? "&" : "?") + "local=1" + (dry ? "&dry=1" : "")).openConnection();
                h.setConnectTimeout(8000); h.setReadTimeout(8000);
                InputStream in = h.getResponseCode() < 400 ? h.getInputStream() : h.getErrorStream();
                ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] buf = new byte[4096]; int n;
                while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
                h.disconnect();
                JSONObject j = new JSONObject(b.toString("UTF-8"));
                j.put("_code", h.getResponseCode());
                return j;
            } catch (Exception e) {
                try { Thread.sleep(4000); } catch (InterruptedException ie) { return null; }
            }
        }
        return null;
    }

    static void notify(Context c, String title, String body, String path) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CH) == null) {
            NotificationChannel ch = new NotificationChannel(CH, "Atgādinājumi", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Odometra un grāmatvedības atgādinājumi");
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(HOST + (path == null ? "" : path)));
        open.setClassName(c, "com.google.androidbrowserhelper.trusted.LauncherActivity");
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pi = PendingIntent.getActivity(c, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new Notification.Builder(c, CH)
            .setSmallIcon(R.drawable.ic_notif).setColor(0xFF9E2A35)
            .setContentTitle(title).setContentText(body).setStyle(new Notification.BigTextStyle().bigText(body))
            .setContentIntent(pi).setAutoCancel(true).build();
        try { nm.notify(7, n); } catch (SecurityException e) { /* nav atļaujas */ }
    }

    /** Pilns cikls: jautā serverim un, ja vajag, rāda paziņojumu. Atgriež cilvēkam saprotamu rezultātu. */
    static String run(Context c, boolean dry) {
        JSONObject j = ask(c, dry);
        if (j == null) return prefs(c).getString("url", "").isEmpty() ? "Vēl nav saites no paneļa (2. solis)." : "Neizdevās sazināties ar serveri (internets?).";
        if (j.optInt("_code") == 401) return "Saite vairs nav derīga. Panelī vēlreiz spied \"Savienot ar Android lietotni\".";
        if (j.optBoolean("need")) {
            notify(c, j.optString("title", "Odometrs"), j.optString("body", "Nofotografē odometru."), j.optString("url", "odometrs/"));
            return "Paziņojums parādīts.";
        }
        return "Viss kārtībā, šobrīd atgādinājums nav vajadzīgs (" + j.optString("reason", j.optString("error", "")) + ").";
    }
}
