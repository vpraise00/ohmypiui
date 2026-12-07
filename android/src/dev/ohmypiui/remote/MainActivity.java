package dev.ohmypiui.remote;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.security.SecureRandom;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The whole app: one WebView showing the OhmyPiUI page served by the user's PC, plus a small
 * bridge for what a page cannot do itself (notifications, staying connected, system bar colours).
 *
 * Security model
 * - The WebView only ever loads the bundled connect page or the one PC the user confirmed.
 *   Every other link opens in the browser.
 * - Only private-network addresses are accepted as a PC, whether typed or handed over by an
 *   ompui:// link, and a link never connects without the user confirming the address.
 * - The bridge object is visible to every frame, including sandboxed frames showing
 *   model-written HTML. Each call must carry a random key that is only given to the top-level
 *   page, so those frames cannot use it.
 */
public class MainActivity extends Activity {
	static final String PREFS = "ompui";
	static final String KEY_SERVER = "server";
	static final String KEY_KEEP_ALIVE = "keepAlive";
	static final String EXTRA_OPEN = "open";
	static final String CHANNEL_EVENTS = "events";
	private static final String CONNECT_PAGE = "file:///android_asset/connect.html";
	private static final int REQ_FILE = 1;
	private static final int REQ_NOTIFY = 2;
	private static final Pattern IPV4 = Pattern.compile("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$");
	private static final Pattern HEX_COLOR = Pattern.compile("^#[0-9a-fA-F]{6}$");

	private FrameLayout root;
	private WebView web;
	private SharedPreferences prefs;
	private String server;
	private String bridgeKey;
	private String pendingOpen;
	private ValueCallback<Uri[]> fileCallback;

	@Override
	protected void onCreate(Bundle savedInstanceState) {
		super.onCreate(savedInstanceState);
		prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
		server = prefs.getString(KEY_SERVER, null);
		bridgeKey = randomKey();

		root = new FrameLayout(this);
		root.setBackgroundColor(getColor(R.color.bg));
		web = new WebView(this);
		root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
		setContentView(root);
		drawEdgeToEdge();
		createChannels();
		setUpWebView();

		if (Build.VERSION.SDK_INT >= 33) {
			getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
		}
		if (prefs.getBoolean(KEY_KEEP_ALIVE, false) && server != null) KeepAliveService.start(this);

		if (server != null) web.loadUrl(server + "/");
		else web.loadUrl(CONNECT_PAGE);
		handleIntent(getIntent());
	}

	@Override
	protected void onNewIntent(Intent intent) {
		super.onNewIntent(intent);
		setIntent(intent);
		handleIntent(intent);
	}

	// ── window ──────────────────────────────────────────────────────────────

	/**
	 * Android 15+ always draws apps behind the system bars. The page gets the real, usable
	 * area: the container is padded by the bars, the display cutout and the keyboard, and its
	 * background shows through behind the bars.
	 */
	@SuppressWarnings("deprecation")
	private void drawEdgeToEdge() {
		if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
		else root.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
		root.setOnApplyWindowInsetsListener((v, insets) -> {
			if (Build.VERSION.SDK_INT >= 30) {
				Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
				Insets ime = insets.getInsets(WindowInsets.Type.ime());
				v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
				return WindowInsets.CONSUMED;
			}
			v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
			return insets.consumeSystemWindowInsets();
		});
		applyBars(isNight(), null);
	}

	private boolean isNight() {
		return (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES;
	}

	/** Dark page: light icons on the bars, and the other way round. */
	@SuppressWarnings("deprecation")
	private void applyBars(boolean dark, String color) {
		if (color != null && HEX_COLOR.matcher(color).matches()) root.setBackgroundColor(Color.parseColor(color));
		if (Build.VERSION.SDK_INT >= 30) {
			WindowInsetsController c = getWindow().getInsetsController();
			if (c == null) return;
			int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
			c.setSystemBarsAppearance(dark ? 0 : light, light);
		} else {
			int flags = root.getSystemUiVisibility();
			int light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
			root.setSystemUiVisibility(dark ? flags & ~light : flags | light);
		}
	}

	// ── web view ────────────────────────────────────────────────────────────

	private void setUpWebView() {
		WebSettings s = web.getSettings();
		s.setJavaScriptEnabled(true);
		s.setDomStorageEnabled(true);
		s.setMediaPlaybackRequiresUserGesture(false);
		s.setAllowContentAccess(false);
		s.setAllowFileAccess(false);
		s.setSupportMultipleWindows(false);
		s.setTextZoom(100);
		s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
		s.setUserAgentString(s.getUserAgentString() + " OhmyPiUI-Android/" + versionName());
		web.setOverScrollMode(View.OVER_SCROLL_NEVER);
		web.setBackgroundColor(Color.TRANSPARENT);
		web.addJavascriptInterface(new Bridge(), "OmpNative");

		web.setWebViewClient(new WebViewClient() {
			@Override
			public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
				Uri url = request.getUrl();
				if (isOwn(url)) return false;
				openExternally(url);
				return true;
			}

			@Override
			public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
				giveKey(view, url);
			}

			@Override
			public void onPageFinished(WebView view, String url) {
				giveKey(view, url);
				if (pendingOpen != null && url != null && !url.startsWith("file:")) {
					view.evaluateJavascript("window.__ompOpen&&window.__ompOpen(" + JSONObject.quote(pendingOpen) + ")", null);
					pendingOpen = null;
				}
			}

			@Override
			public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
				// The PC is off, on another network, or Remote Control was switched off.
				if (request.isForMainFrame() && isOwn(request.getUrl()) && !"file".equals(request.getUrl().getScheme())) {
					view.loadUrl(CONNECT_PAGE + "#unreachable");
				}
			}
		});

		web.setWebChromeClient(new WebChromeClient() {
			@Override
			public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
				if (fileCallback != null) fileCallback.onReceiveValue(null);
				fileCallback = callback;
				try {
					startActivityForResult(params.createIntent(), REQ_FILE);
				} catch (ActivityNotFoundException e) {
					fileCallback = null;
					callback.onReceiveValue(null);
				}
				return true;
			}

			@Override
			public void onPermissionRequest(PermissionRequest request) {
				// The page needs no camera, microphone or location.
				request.deny();
			}
		});

		// A file the PC sends as an attachment (a file the agent made): saved to Downloads.
		web.setDownloadListener((url, userAgent, disposition, mime, length) -> download(url));
	}

	/**
	 * Only files of the connected PC. The device token travels in a header rather than in the
	 * address the system download list keeps.
	 */
	private void download(String url) {
		Uri uri = Uri.parse(url);
		if (server == null || !server.equals(originOf(uri))) return;
		String name = uri.getQueryParameter("path");
		if (name == null || name.isEmpty()) name = uri.getLastPathSegment();
		if (name == null) name = "file";
		name = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1).replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
		if (name.isEmpty() || name.startsWith(".")) name = "file" + name;
		try {
			Uri.Builder clean = uri.buildUpon().clearQuery();
			String token = null;
			for (String key : uri.getQueryParameterNames()) {
				if ("token".equals(key)) token = uri.getQueryParameter(key);
				else clean.appendQueryParameter(key, uri.getQueryParameter(key));
			}
			DownloadManager.Request request = new DownloadManager.Request(clean.build());
			if (token != null) request.addRequestHeader("x-ompui-token", token);
			int dot = name.lastIndexOf('.');
			String type = dot < 0 ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot + 1).toLowerCase(java.util.Locale.ROOT));
			if (type != null) request.setMimeType(type);
			request.setTitle(name);
			request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
			request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
			getSystemService(DownloadManager.class).enqueue(request);
			Toast.makeText(this, getString(R.string.download_started, name), Toast.LENGTH_SHORT).show();
		} catch (RuntimeException e) {
			Toast.makeText(this, R.string.download_failed, Toast.LENGTH_LONG).show();
		}
	}

	/** Hands the bridge key to the top-level page. Sandboxed child frames cannot read it. */
	private void giveKey(WebView view, String url) {
		if (url == null || !isOwn(Uri.parse(url))) return;
		view.evaluateJavascript("window.__ompKey=" + JSONObject.quote(bridgeKey) + ";", null);
	}

	private boolean isOwn(Uri url) {
		if (url == null) return false;
		if ("file".equals(url.getScheme())) return url.toString().startsWith(CONNECT_PAGE);
		return server != null && server.equals(originOf(url));
	}

	private void openExternally(Uri url) {
		String scheme = url.getScheme();
		if (!"http".equals(scheme) && !"https".equals(scheme)) return;
		try {
			startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
		} catch (ActivityNotFoundException ignored) {
			// no browser installed
		}
	}

	@Override
	protected void onActivityResult(int requestCode, int resultCode, Intent data) {
		super.onActivityResult(requestCode, resultCode, data);
		if (requestCode == REQ_FILE && fileCallback != null) {
			fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
			fileCallback = null;
		}
	}

	// ── connecting ──────────────────────────────────────────────────────────

	private void handleIntent(Intent intent) {
		if (intent == null) return;
		String open = intent.getStringExtra(EXTRA_OPEN);
		if (open != null) {
			pendingOpen = open;
			web.evaluateJavascript("window.__ompOpen&&window.__ompOpen(" + JSONObject.quote(open) + ")", null);
		}
		Uri data = intent.getData();
		if (data == null || !"ompui".equals(data.getScheme()) || !"connect".equals(data.getHost())) return;
		intent.setData(null);
		final String origin = cleanAddress(data.getQueryParameter("u"));
		if (origin == null) {
			new AlertDialog.Builder(this).setMessage(R.string.bad_address).setPositiveButton(android.R.string.ok, null).show();
			return;
		}
		if (origin.equals(server)) return;
		// Any app or web page can fire this link, so it never connects on its own.
		new AlertDialog.Builder(this)
			.setTitle(R.string.connect_title)
			.setMessage(getString(R.string.connect_message, origin))
			.setNegativeButton(android.R.string.cancel, null)
			.setPositiveButton(R.string.connect, (d, w) -> connectTo(origin))
			.show();
	}

	private void connectTo(String origin) {
		server = origin;
		prefs.edit().putString(KEY_SERVER, origin).apply();
		bridgeKey = randomKey();
		web.clearHistory();
		web.loadUrl(origin + "/");
		if (prefs.getBoolean(KEY_KEEP_ALIVE, false)) KeepAliveService.start(this);
	}

	private void disconnect() {
		server = null;
		prefs.edit().remove(KEY_SERVER).apply();
		KeepAliveService.stop(this);
		bridgeKey = randomKey();
		web.clearHistory();
		web.loadUrl(CONNECT_PAGE);
	}

	/** "192.168.0.5:4318", "http://192.168.0.5:4318/x" → "http://192.168.0.5:4318"; null if not allowed. */
	static String cleanAddress(String raw) {
		if (raw == null) return null;
		String text = raw.trim();
		if (text.isEmpty() || text.length() > 200) return null;
		if (!text.contains("://")) text = "http://" + text;
		Uri uri = Uri.parse(text);
		String scheme = uri.getScheme();
		String host = uri.getHost();
		if (host == null || !("http".equals(scheme) || "https".equals(scheme))) return null;
		if (uri.getUserInfo() != null) return null;
		host = host.toLowerCase(java.util.Locale.ROOT);
		if (!isPrivateHost(host)) return null;
		int port = uri.getPort();
		if (port == -1) return scheme + "://" + host;
		if (port < 1 || port > 65535) return null;
		return scheme + "://" + host + ":" + port;
	}

	private static String originOf(Uri uri) {
		String scheme = uri.getScheme();
		String host = uri.getHost();
		if (scheme == null || host == null) return null;
		host = host.toLowerCase(java.util.Locale.ROOT);
		return uri.getPort() == -1 ? scheme + "://" + host : scheme + "://" + host + ":" + uri.getPort();
	}

	/** Home and office networks, VPN ranges such as Tailscale's, and mDNS names. Nothing public. */
	static boolean isPrivateHost(String host) {
		if ("localhost".equals(host) || host.endsWith(".local")) return true;
		Matcher m = IPV4.matcher(host);
		if (!m.matches()) return false;
		int a = Integer.parseInt(m.group(1));
		int b = Integer.parseInt(m.group(2));
		int c = Integer.parseInt(m.group(3));
		int d = Integer.parseInt(m.group(4));
		if (a > 255 || b > 255 || c > 255 || d > 255) return false;
		return a == 10 || a == 127 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168) || (a == 169 && b == 254) || (a == 100 && b >= 64 && b <= 127);
	}

	private static String randomKey() {
		byte[] bytes = new byte[24];
		new SecureRandom().nextBytes(bytes);
		StringBuilder sb = new StringBuilder();
		for (byte x : bytes) sb.append(String.format("%02x", x));
		return sb.toString();
	}

	private String versionName() {
		try {
			return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
		} catch (PackageManager.NameNotFoundException e) {
			return "?";
		}
	}

	// ── back key ────────────────────────────────────────────────────────────

	/** The page closes its own drawer or panel first; only then does the app go to the background. */
	private void handleBack() {
		web.evaluateJavascript("(window.__ompBack&&window.__ompBack())===true", value -> {
			if (!"true".equals(value)) moveTaskToBack(true);
		});
	}

	@Override
	@SuppressWarnings("deprecation")
	public void onBackPressed() {
		handleBack();
	}

	// ── notifications ───────────────────────────────────────────────────────

	private void createChannels() {
		NotificationManager nm = getSystemService(NotificationManager.class);
		nm.createNotificationChannel(new NotificationChannel(CHANNEL_EVENTS, getString(R.string.channel_events), NotificationManager.IMPORTANCE_HIGH));
		NotificationChannel link = new NotificationChannel(KeepAliveService.CHANNEL, getString(R.string.channel_link), NotificationManager.IMPORTANCE_LOW);
		link.setShowBadge(false);
		nm.createNotificationChannel(link);
	}

	private boolean canNotify() {
		return getSystemService(NotificationManager.class).areNotificationsEnabled();
	}

	private void postNotification(String title, String body, String tag) {
		if (!canNotify()) return;
		Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
		if (tag != null && !tag.isEmpty()) open.putExtra(EXTRA_OPEN, tag);
		int id = tag == null || tag.isEmpty() ? 1000 : 1000 + (tag.hashCode() & 0xffff);
		PendingIntent tap = PendingIntent.getActivity(this, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
		Notification n = new Notification.Builder(this, CHANNEL_EVENTS)
			.setSmallIcon(R.drawable.ic_notify)
			.setContentTitle(clip(title, 120))
			.setContentText(clip(body, 400))
			.setStyle(new Notification.BigTextStyle().bigText(clip(body, 400)))
			.setColor(getColor(R.color.accent))
			.setAutoCancel(true)
			.setContentIntent(tap)
			.build();
		getSystemService(NotificationManager.class).notify(id, n);
	}

	private static String clip(String s, int max) {
		if (s == null) return "";
		return s.length() > max ? s.substring(0, max) : s;
	}

	// ── bridge ──────────────────────────────────────────────────────────────

	/** Methods run on a WebView thread; anything touching views hops to the main thread. */
	private final class Bridge {
		private boolean ok(String key) {
			return key != null && key.equals(bridgeKey);
		}

		@JavascriptInterface
		public String version() {
			return versionName();
		}

		@JavascriptInterface
		public void notify(String key, final String title, final String body, final String tag) {
			if (ok(key)) runOnUiThread(() -> postNotification(title, body, tag));
		}

		@JavascriptInterface
		public boolean canNotify(String key) {
			return ok(key) && MainActivity.this.canNotify();
		}

		@JavascriptInterface
		public void requestNotifications(String key) {
			if (!ok(key)) return;
			runOnUiThread(() -> {
				if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
					requestPermissions(new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, REQ_NOTIFY);
				} else if (!MainActivity.this.canNotify()) {
					// Switched off in system settings: only the user can turn it back on there.
					startActivity(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName()));
				}
			});
		}

		@JavascriptInterface
		public void setKeepAlive(String key, final boolean on) {
			if (!ok(key)) return;
			prefs.edit().putBoolean(KEY_KEEP_ALIVE, on).apply();
			runOnUiThread(() -> {
				if (on && server != null) KeepAliveService.start(MainActivity.this);
				else KeepAliveService.stop(MainActivity.this);
			});
		}

		@JavascriptInterface
		public boolean getKeepAlive(String key) {
			return ok(key) && prefs.getBoolean(KEY_KEEP_ALIVE, false);
		}

		@JavascriptInterface
		public void setBars(String key, final boolean dark, final String color) {
			if (ok(key)) runOnUiThread(() -> applyBars(dark, color));
		}

		@JavascriptInterface
		public void disconnect(String key) {
			if (ok(key)) runOnUiThread(MainActivity.this::disconnect);
		}

		/** From the connect page: returns an error message, or "" when the address was accepted. */
		@JavascriptInterface
		public String connect(String key, String address) {
			if (!ok(key)) return "";
			final String origin = cleanAddress(address);
			if (origin == null) return getString(R.string.bad_address);
			runOnUiThread(() -> connectTo(origin));
			return "";
		}

		@JavascriptInterface
		public String lastServer(String key) {
			if (!ok(key)) return "";
			String last = prefs.getString("lastServer", "");
			return last == null ? "" : last;
		}
	}

	@Override
	protected void onStop() {
		super.onStop();
		if (server != null) prefs.edit().putString("lastServer", server).apply();
	}

	@Override
	protected void onDestroy() {
		root.removeView(web);
		web.destroy();
		super.onDestroy();
	}
}
