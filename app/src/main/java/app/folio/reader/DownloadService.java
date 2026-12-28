package app.folio.reader;

import android.app.*;
import android.content.Intent;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

/** Keeps the process alive while books are downloading. */
public class DownloadService extends Service {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable check = new Runnable() {
        @Override public void run() {
            if (Books.get(DownloadService.this).busy()) handler.postDelayed(this, 1500);
            else stopSelf();
        }
    };

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("downloads", "Downloads", NotificationManager.IMPORTANCE_LOW));
        startForeground(1, new Notification.Builder(this, "downloads")
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle("VORQEN is downloading")
                .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE))
                .setOngoing(true)
                .build());
        handler.removeCallbacks(check);
        handler.postDelayed(check, 1500);
        return START_NOT_STICKY;
    }

    @Override public void onTimeout(int startId, int type) { stopSelf(); }
    @Override public void onDestroy() { handler.removeCallbacks(check); }
    @Override public IBinder onBind(Intent i) { return null; }
}
