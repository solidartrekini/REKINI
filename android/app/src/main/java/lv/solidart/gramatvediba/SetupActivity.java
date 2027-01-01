package lv.solidart.gramatvediba;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/** Pirmajā atvēršanā (un no īsceļa "Auto Bluetooth"): atļaujas, saite no paneļa, auto Bluetooth ierīce, Xiaomi iestatījumi. */
public class SetupActivity extends Activity {
    private LinearLayout root;
    private RadioGroup devs;
    private TextView permSt, urlSt, devSt;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        Uri data = getIntent().getData();
        boolean fromLink = data != null && "gramatvediba".equals(data.getScheme());
        if (fromLink && data.getQueryParameter("u") != null) {
            String u = data.getQueryParameter("u");
            if (u.startsWith(Check.HOST + "api/panel/trigger?")) { Check.prefs(this).edit().putString("url", u).apply(); Toast.makeText(this, "Saite no paneļa saglabāta", Toast.LENGTH_LONG).show(); }
        }
        if (!fromLink && Check.prefs(this).getBoolean("seen", false)) { openPanel(); return; }
        build();
    }

    @Override protected void onResume() { super.onResume(); if (root != null) refresh(); }

    private void openPanel() {
        Check.prefs(this).edit().putBoolean("seen", true).apply();
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(Check.HOST));
        i.setClassName(this, "com.google.androidbrowserhelper.trusted.LauncherActivity");
        startActivity(i);
        finish();
    }

    private int dp(int v) { return (int) (v * getResources().getDisplayMetrics().density); }
    private TextView text(String s, int size, boolean bold) {
        TextView t = new TextView(this); t.setText(s); t.setTextSize(size); t.setTextColor(Color.parseColor("#18201E"));
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(6), 0, dp(6)); root.addView(t); return t;
    }
    private Button button(String s, boolean primary, View.OnClickListener l) {
        Button x = new Button(this); x.setText(s); x.setAllCaps(false); x.setTextSize(16); x.setOnClickListener(l);
        if (primary) { x.setBackgroundColor(Color.parseColor("#9E2A35")); x.setTextColor(Color.WHITE); }
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2); lp.setMargins(0, dp(6), 0, dp(6));
        root.addView(x, lp); return x;
    }

    private void build() {
        ScrollView sv = new ScrollView(this); sv.setBackgroundColor(Color.parseColor("#EEF0EF"));
        root = new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setPadding(dp(20), dp(28), dp(20), dp(40));
        sv.addView(root); setContentView(sv);

        text("Grāmatvedība", 26, true);
        text("Atgādinājums, iedarbinot auto. Kad telefons pieslēdzas auto Bluetooth (piem., Baseus), lietotne pajautā serverim, vai jānofotografē odometrs. Ja jā, parādās paziņojums. Citās reizēs nekas nenotiek.", 15, false);

        text("1. Atļaujas", 18, true);
        permSt = text("", 15, false);
        button("Atļaut Bluetooth un paziņojumus", true, v -> {
            List<String> p = new ArrayList<>();
            if (Build.VERSION.SDK_INT >= 31) p.add(Manifest.permission.BLUETOOTH_CONNECT);
            if (Build.VERSION.SDK_INT >= 33) p.add(Manifest.permission.POST_NOTIFICATIONS);
            if (!p.isEmpty()) requestPermissions(p.toArray(new String[0]), 1);
        });

        text("2. Saite no paneļa", 18, true);
        urlSt = text("", 15, false);
        button("Ielīmēt saiti (ja nokopēji panelī)", false, v -> {
            ClipboardManager cm = getSystemService(ClipboardManager.class);
            CharSequence s = cm.hasPrimaryClip() && cm.getPrimaryClip().getItemCount() > 0 ? cm.getPrimaryClip().getItemAt(0).getText() : null;
            String u = s == null ? "" : s.toString().trim();
            if (u.startsWith(Check.HOST + "api/panel/trigger?")) { Check.prefs(this).edit().putString("url", u).apply(); refresh(); Toast.makeText(this, "Saite saglabāta", Toast.LENGTH_SHORT).show(); }
            else Toast.makeText(this, "Starpliktuvē nav paneļa saites. Panelī spied \"Kopēt saiti\".", Toast.LENGTH_LONG).show();
        });

        text("3. Auto Bluetooth ierīce", 18, true);
        devSt = text("", 15, false);
        devs = new RadioGroup(this); root.addView(devs);
        devs.setOnCheckedChangeListener((g, id) -> {
            RadioButton r = g.findViewById(id);
            if (r != null && r.isPressed()) { Check.prefs(this).edit().putString("bt", (String) r.getTag()).putString("btName", r.getText().toString()).apply(); refreshStatus(); }
        });

        text("4. Xiaomi iestatījumi", 18, true);
        text("Lai Xiaomi neaptur lietotni fonā: atvērtajā lapā ieslēdz \"Automātiskā palaišana\" (Autostart), un sadaļā \"Akumulatora taupītājs\" izvēlies \"Bez ierobežojumiem\".", 15, false);
        button("Atvērt šīs lietotnes iestatījumus", false, v -> startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))));

        text("5. Pārbaude", 18, true);
        button("Pārbaudīt tagad", false, v -> new Thread(() -> { String r = Check.run(getApplicationContext(), true); runOnUiThread(() -> Toast.makeText(this, r, Toast.LENGTH_LONG).show()); }).start());

        TextView gap = text("", 8, false); gap.setGravity(Gravity.CENTER);
        button("Atvērt paneli", true, v -> openPanel());
        text("Šos iestatījumus vēlāk atradīsi, ilgi turot lietotnes ikonu → \"Auto Bluetooth\".", 13, false);
        refresh();
    }

    @Override public void onRequestPermissionsResult(int rc, String[] p, int[] g) { refresh(); }

    private boolean btOk() { return Build.VERSION.SDK_INT < 31 || checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED; }
    private boolean notifOk() { return Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED; }

    private void refresh() {
        devs.removeAllViews();
        if (btOk()) {
            BluetoothAdapter a = getSystemService(BluetoothManager.class).getAdapter();
            Set<BluetoothDevice> set = null;
            try { set = a == null ? null : a.getBondedDevices(); } catch (SecurityException e) { }
            String sel = Check.prefs(this).getString("bt", "");
            if (set != null) for (BluetoothDevice d : set) {
                RadioButton r = new RadioButton(this); r.setTextSize(16);
                String n = null; try { n = d.getName(); } catch (SecurityException e) { }
                r.setText(n == null || n.isEmpty() ? d.getAddress() : n); r.setTag(d.getAddress());
                r.setId(View.generateViewId()); devs.addView(r);
                if (d.getAddress().equalsIgnoreCase(sel)) r.setChecked(true);
            }
        }
        refreshStatus();
    }
    private void refreshStatus() {
        permSt.setText((btOk() ? "✓ Bluetooth atļauts" : "✗ Bluetooth nav atļauts") + "\n" + (notifOk() ? "✓ Paziņojumi atļauti" : "✗ Paziņojumi nav atļauti"));
        boolean hasUrl = !Check.prefs(this).getString("url", "").isEmpty();
        urlSt.setText(hasUrl ? "✓ Saite saglabāta" : "Atver paneli → sadaļa \"Atgādinājums, iedarbinot auto\" → spied \"Savienot ar Android lietotni\". Tā atgriezīs tevi šeit ar saglabātu saiti.");
        String name = Check.prefs(this).getString("btName", "");
        devSt.setText(!btOk() ? "Vispirms atļauj Bluetooth (1. solis)." : name.isEmpty() ? "Atzīmē savu auto ierīci (piem., Baseus). Tai jābūt jau savienotai ar telefonu." : "✓ Izvēlēta: " + name);
    }
}
