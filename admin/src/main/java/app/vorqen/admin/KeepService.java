package app.vorqen.admin;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/** Keeps the app and the processor awake while books are being added, so the owner can use other apps. */
public class KeepService extends Service {
    static volatile boolean running, wanted;
    private PowerManager.WakeLock lock;

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager notices = getSystemService(NotificationManager.class);
        notices.createNotificationChannel(new NotificationChannel("work", "Adding books", NotificationManager.IMPORTANCE_LOW));
        Notification n = new Notification.Builder(this, "work")
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle("VORQEN Admin is adding books")
                .setContentText("Tap to see progress. Do not swipe the app away.")
                .setContentIntent(PendingIntent.getActivity(this, 0,
                        new Intent(this, AdminActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE))
                .setOngoing(true)
                .build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(1, n);
        if (lock == null) {
            lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "vorqen:adding");
            lock.acquire(6 * 60 * 60 * 1000L);
        }
        running = true;
        if (!wanted) stopSelf(); // the work ended while the service was still starting
        return START_NOT_STICKY;
    }

    // Android allows this kind of work for some hours a day, then asks it to stop.
    @Override public void onTimeout(int startId, int type) { stopSelf(); }

    @Override public void onDestroy() {
        running = false;
        if (lock != null && lock.isHeld()) lock.release();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
