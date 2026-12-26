package app.delawaresports;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.util.List;

/** Fires a reminder, and sets them all again after the phone restarts. */
public class Remind extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        long now = System.currentTimeMillis();
        if (i.getData() != null && "ds".equals(i.getData().getScheme())) {
            List<String> p = i.getData().getPathSegments();
            if (p.size() == 2) try { Sync.remind(c, p.get(0), Integer.parseInt(p.get(1)), now); } catch (NumberFormatException e) { }
        } else { Sync.schedule(c, Sync.known(c), now); Daily.plan(c); }
    }
}
