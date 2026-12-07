package dev.ohmypiui.remote;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/**
 * Optional (off by default): keeps the app's process in the foreground class so the page's
 * connection to the PC survives while the app is not on screen, and notifications keep coming.
 * It does no work of its own. The system can still stop the app under memory pressure.
 */
public class KeepAliveService extends Service {
	static final String CHANNEL = "link";
	private static final int ID = 1;

	static void start(Context context) {
		try {
			context.startForegroundService(new Intent(context, KeepAliveService.class));
		} catch (RuntimeException ignored) {
			// Not allowed to start from the background right now; it starts on the next launch.
		}
	}

	static void stop(Context context) {
		context.stopService(new Intent(context, KeepAliveService.class));
	}

	@Override
	public int onStartCommand(Intent intent, int flags, int startId) {
		PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
		Notification n = new Notification.Builder(this, CHANNEL)
			.setSmallIcon(R.drawable.ic_notify)
			.setContentTitle(getString(R.string.link_title))
			.setContentText(getString(R.string.link_text))
			.setOngoing(true)
			.setContentIntent(open)
			.build();
		try {
			if (Build.VERSION.SDK_INT >= 34) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
			else startForeground(ID, n);
		} catch (RuntimeException e) {
			stopSelf();
		}
		return START_STICKY;
	}

	@Override
	public IBinder onBind(Intent intent) {
		return null;
	}
}
