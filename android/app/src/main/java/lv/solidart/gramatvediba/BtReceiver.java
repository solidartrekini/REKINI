package lv.solidart.gramatvediba;

import android.bluetooth.BluetoothDevice;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Kad telefons pieslēdzas izvēlētajai auto Bluetooth ierīcei, pārbauda, vai jānofotografē odometrs. Neko neieraksta. */
public class BtReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        if (!BluetoothDevice.ACTION_ACL_CONNECTED.equals(i.getAction())) return;
        BluetoothDevice d = i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
        String want = Check.prefs(c).getString("bt", "");
        if (d == null || want.isEmpty() || !want.equalsIgnoreCase(d.getAddress())) return;
        final PendingResult pr = goAsync();
        final Context app = c.getApplicationContext();
        new Thread(() -> { try { Check.run(app, false); } finally { pr.finish(); } }).start();
    }
}
