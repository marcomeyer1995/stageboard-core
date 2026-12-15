package de.stageboard.app;

import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.math.BigInteger;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.spec.ECGenParameterSpec;
import java.util.Date;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.security.auth.x500.X500Principal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

/**
 * The tablet as the band's host (host backup, #947, docs/25 §6g - built on the 2026-11-07 spike,
 * §6a): a small web server in the app. The clock (`/time`), `/host/info`, the live channels and
 * the audio tracks (`/audio`, files in the app's storage, #781) are answered here, natively; every
 * other request goes to the app (sync-host and the band's access) over the band database it
 * already holds, and its answer comes back through respond().
 * HTTP/1.1 over TLS, one thread per connection, kept alive for the next request. The app pushes
 * who this host is and whether it serves the band (`setState`) - while it is a passive backup
 * nothing of the band goes over the wire: no `/db`, no live channels. Access: the band's device
 * logins (docs/25 §6b, C) - checked in the app against the band's `host-accounts`; for the live
 * channels the answer is remembered here.
 */
@CapacitorPlugin(name = "LocalHost")
public class LocalHostPlugin extends Plugin {
    private ServerSocket server;
    private int listenPort = 8443;
    /** What the app pushed last: `/time` says who answers and under which epoch, and nothing of the
     * band is served before the app says this host has taken over. */
    private volatile String hostId = "";
    private volatile int epoch = 1;
    private volatile boolean active = false;
    /** Bands this host serves whatever the lease says (#962): the ones it founded. The live channels of any other band follow `active`. */
    private volatile java.util.Set<String> servedBands = java.util.Collections.emptySet();
    private volatile long clockOffsetMs = 0;
    /** The protocol this build speaks and the oldest player it serves (#889) - set by the app from shared-types, 0 until then. */
    private volatile int protocol = 0;
    private volatile int minPlayerProtocol = 0;
    /** Whether `/audio` is served: the app's `serving()` with no band named - it holds a band it founded, or the lease makes it the band host. */
    private volatile boolean audioServing = false;
    /** The tracks this host serves (#781): files in the app's own storage, one per track and revision - the rules of every host
     * (sync-host `createHostAudio`). Answered here, never through the WebView: a track as Base64 text through the bridge ran the
     * Fire's 128 MB Java heap out when one device uploaded while two downloaded (2026-12-03). */
    private static final java.util.regex.Pattern AUDIO = java.util.regex.Pattern.compile("^/audio/([^/]+)/([^/]+)$");
    private static final java.util.regex.Pattern SAFE_AUDIO_ID = java.util.regex.Pattern.compile("^[a-zA-Z0-9-]+$");
    private static final java.util.regex.Pattern REV = java.util.regex.Pattern.compile("\"rev\"\\s*:\\s*(\\d+)");
    private final Object trackLock = new Object();
    /** Pages that may talk to this host from a browser or the app's WebView: the app itself (Capacitor's
     * origin) and the other hosts of the band, whose pages open the band (the app pushes them). A page of
     * any other origin gets no CORS headers, so the WebView refuses its answer. */
    private volatile java.util.Set<String> allowedOrigins = new java.util.HashSet<>(java.util.Collections.singletonList("https://localhost"));
    /** The CORS headers of the request this thread is answering (empty for no or a foreign origin). */
    private final ThreadLocal<String> corsHeaders = ThreadLocal.withInitial(() -> "");
    /** Wi-Fi power saving delayed a push after a pause by up to 125 ms (spike, 2026-11-07) - while
     * this device is the host, its Wi-Fi stays in low-latency mode (an app lock, no setting). */
    private android.net.wifi.WifiManager.WifiLock wifiLock;
    /** Live-channel logins the app accepted, per "<band db>\n<Authorization>" - until when. */
    private final Map<String, Long> allowed = new ConcurrentHashMap<>();
    private static final long REMEMBER_MS = 5 * 60_000;
    private final PendingRequests pending = new PendingRequests();
    /** Live channels (Play, switches): per "<band>/<topic>" the open streams - relayed natively,
     * without the WebView, like the Host's push hubs (show-state, switch-state). */
    /** The latest snapshot of a channel that sends its whole state (presence): a stream gets it on connecting. */
    private final Map<String, String> snapshots = new ConcurrentHashMap<>();
    private final Map<String, java.util.Set<OutputStream>> streams = new ConcurrentHashMap<>();
    private static final java.util.regex.Pattern LIVE = java.util.regex.Pattern.compile("^/workspaces/([^/]+)/(show-state|switch-state|presence)/(stream|push)$");


    /**
     * Who this device's host would be, without starting it (#1132): the certificate fingerprint (made once if there is none yet), the
     * port and the Wi-Fi address. The device announces port and fingerprint while it may become host, so the stage map can name it host without an address typed.
     */
    @PluginMethod
    public void identity(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("certFingerprint", fingerprint());
            ret.put("port", 8443);
            ret.put("address", lanAddress());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("certificate: " + e.getMessage());
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        int port = call.getInt("port", 8443);
        listenPort = port;
        allowed.clear();
        try {
            if (server != null) server.close();
            server = tlsContext().getServerSocketFactory().createServerSocket(port, 64);
        } catch (Exception e) {
            call.reject("listen failed: " + e.getMessage());
            return;
        }
        android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager) getContext().getApplicationContext().getSystemService(android.content.Context.WIFI_SERVICE);
        if (wm != null && wifiLock == null) {
            int mode = android.os.Build.VERSION.SDK_INT >= 29 ? android.net.wifi.WifiManager.WIFI_MODE_FULL_LOW_LATENCY : android.net.wifi.WifiManager.WIFI_MODE_FULL_HIGH_PERF;
            wifiLock = wm.createWifiLock(mode, "stageboard-host");
            wifiLock.acquire();
        }
        Thread accept = new Thread(this::acceptLoop, "localhost-accept");
        accept.setDaemon(true);
        accept.start();
        JSObject ret = new JSObject();
        ret.put("port", port);
        ret.put("address", lanAddress());
        String fp;
        try {
            fp = fingerprint();
        } catch (Exception e) {
            call.reject("certificate: " + e.getMessage());
            return;
        }
        ret.put("certFingerprint", fp);
        announce(call.getString("name", "StageBoard Android"), port, fp);
        call.resolve(ret);
    }

    /** The service a host announces on the network (#1054) - the same type, port and TXT records as the laptop host's mDNS responder. */
    private static final String SERVICE_TYPE = "_stageboard._tcp";
    private android.net.nsd.NsdManager.RegistrationListener announced;

    /**
     * Announces this host on the network (#1054): a new device's join screen lists it under "Host im Netzwerk" (HostDiscoveryPlugin) and pins
     * the certificate named in `fp`. Android's own mDNS stack does it; a name taken on the network is renamed by Android. Best effort: a
     * failure only means the host has to be typed in by address.
     */
    private void announce(String name, int port, String fp) {
        unannounce();
        android.net.nsd.NsdManager nsd = (android.net.nsd.NsdManager) getContext().getSystemService(android.content.Context.NSD_SERVICE);
        if (nsd == null) return;
        android.net.nsd.NsdServiceInfo info = new android.net.nsd.NsdServiceInfo();
        info.setServiceName(name);
        info.setServiceType(SERVICE_TYPE);
        info.setPort(port);
        info.setAttribute("v", "1");
        info.setAttribute("fp", fp);
        // On this device's own band hotspot Android announces nothing: there the small responder does (#1133).
        java.util.Map<String, String> txt = new java.util.LinkedHashMap<>();
        txt.put("v", "1");
        txt.put("fp", fp);
        HotspotMdns.get().setService("host", name, SERVICE_TYPE, port, txt);
        android.net.nsd.NsdManager.RegistrationListener listener = new android.net.nsd.NsdManager.RegistrationListener() {
            @Override public void onServiceRegistered(android.net.nsd.NsdServiceInfo registered) {
                android.util.Log.i("StageBoardHost", "announced on the network as " + registered.getServiceName());
            }
            @Override public void onRegistrationFailed(android.net.nsd.NsdServiceInfo failed, int errorCode) {
                android.util.Log.w("StageBoardHost", "network announcement failed: " + errorCode);
                if (announced == this) announced = null;
            }
            @Override public void onServiceUnregistered(android.net.nsd.NsdServiceInfo gone) {}
            @Override public void onUnregistrationFailed(android.net.nsd.NsdServiceInfo gone, int errorCode) {}
        };
        try {
            nsd.registerService(info, android.net.nsd.NsdManager.PROTOCOL_DNS_SD, listener);
            announced = listener;
        } catch (RuntimeException e) {
            android.util.Log.w("StageBoardHost", "network announcement failed: " + e.getMessage());
        }
    }

    private void unannounce() {
        HotspotMdns.get().removeService("host");
        if (announced == null) return;
        android.net.nsd.NsdManager nsd = (android.net.nsd.NsdManager) getContext().getSystemService(android.content.Context.NSD_SERVICE);
        try {
            if (nsd != null) nsd.unregisterService(announced);
        } catch (RuntimeException ignored) {
            // already gone
        }
        announced = null;
    }

    /**
     * The app this tablet can hand out as a host (#1052): its own installed package - the signed release build it runs, so a device that
     * installs it gets updates from any host of the band. Null fields with `shareable: false` for a debug build (another package; offering
     * it as an update would install a second app) or an install split into several files.
     */
    @PluginMethod
    public void appInfo(PluginCall call) {
        JSObject result = new JSObject();
        java.io.File apk = ownApk();
        result.put("shareable", apk != null);
        if (apk != null) {
            try {
                android.content.pm.PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
                long code = android.os.Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
                java.text.SimpleDateFormat iso = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.ROOT);
                iso.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
                result.put("versionCode", code);
                result.put("versionName", info.versionName);
                result.put("builtAt", iso.format(new java.util.Date(info.lastUpdateTime)));
            } catch (android.content.pm.PackageManager.NameNotFoundException e) {
                result.put("shareable", false);
            }
        }
        call.resolve(result);
    }

    /** The installed APK of this app when it can be handed out (#1052): a release build installed as one file - else null. */
    private java.io.File ownApk() {
        android.content.pm.ApplicationInfo app = getContext().getApplicationInfo();
        boolean debuggable = (app.flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        boolean split = app.splitSourceDirs != null && app.splitSourceDirs.length > 0;
        java.io.File apk = new java.io.File(app.sourceDir);
        return !debuggable && !split && apk.isFile() ? apk : null;
    }

    /** `/app/stageboard.apk` (#1052): the installed APK, streamed like a track - never through the WebView (tens of MB). */
    private boolean serveOwnApk(String method, int length, InputStream in, OutputStream out, boolean keepAlive) throws IOException {
        skip(in, length);
        if (!method.equals("GET") && !method.equals("HEAD")) {
            write(out, 405, "application/json", "{\"error\":\"method\"}".getBytes(StandardCharsets.UTF_8), keepAlive);
            return keepAlive;
        }
        java.io.File apk = ownApk();
        if (apk == null) {
            write(out, 404, "application/json", "{\"status\":\"error\",\"message\":\"No app build on this Host\"}".getBytes(StandardCharsets.UTF_8), keepAlive);
            return keepAlive;
        }
        try (java.io.FileInputStream src = new java.io.FileInputStream(apk)) {
            long size = src.getChannel().size();
            out.write(("HTTP/1.1 200 OK\r\nContent-Type: application/vnd.android.package-archive\r\nContent-Length: " + size + "\r\n"
                    + "Content-Disposition: attachment; filename=\"stageboard.apk\"\r\nCache-Control: no-cache\r\n" + corsHeaders.get()
                    + "Connection: " + (keepAlive ? "keep-alive" : "close") + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            if (method.equals("GET")) copy(src, out, size);
            out.flush();
        }
        return keepAlive;
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            if (server != null) server.close();
        } catch (IOException ignored) {
        }
        server = null;
        // Every request still waiting on the app is answered now: the app's own connections to this host must not stay
        // held by answers that will never come (#1062).
        pending.releaseAll();
        unannounce();
        if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        wifiLock = null;
        call.resolve();
    }

    /** What the app says this host is right now: who, which epoch, and whether it serves the band.
     * Repeated every second - cheap, and `/time` must never lag behind a takeover. */
    @PluginMethod
    public void setState(PluginCall call) {
        hostId = call.getString("hostId", "");
        epoch = call.getInt("epoch", 1);
        active = Boolean.TRUE.equals(call.getBoolean("active", false));
        clockOffsetMs = call.getLong("offsetMs", 0L);
        protocol = call.getInt("protocol", 0);
        minPlayerProtocol = call.getInt("minPlayerProtocol", 0);
        java.util.Set<String> origins = new java.util.HashSet<>(java.util.Collections.singletonList("https://localhost"));
        com.getcapacitor.JSArray listed = call.getArray("origins");
        if (listed != null) {
            for (int i = 0; i < listed.length(); i++) {
                String o = listed.optString(i, "");
                if (!o.isEmpty()) origins.add(o);
            }
        }
        allowedOrigins = origins;
        java.util.Set<String> served = new java.util.HashSet<>();
        com.getcapacitor.JSArray bands = call.getArray("servedBands");
        if (bands != null) {
            for (int i = 0; i < bands.length(); i++) {
                String b = bands.optString(i, "");
                if (!b.isEmpty()) served.add(b);
            }
        }
        servedBands = served;
        audioServing = Boolean.TRUE.equals(call.getBoolean("audioServing", false));
        if (!active) allowed.clear();
        call.resolve();
    }

    /** The app's latest snapshot of a channel (presence): kept for new streams and sent to every open one. */
    @PluginMethod
    public void publish(PluginCall call) {
        String channel = call.getString("channel", "");
        String text = call.getString("text", "");
        snapshots.put(channel, text);
        broadcast(channel, ("data: " + text + "\n\n").getBytes(StandardCharsets.UTF_8));
        call.resolve();
    }

    /** The WebView's answer to request `id`. */
    @PluginMethod
    public void respond(PluginCall call) {
        long id = Long.parseLong(call.getString("id", "-1"));
        String text = call.getString("text");
        byte[] body = text != null ? text.getBytes(StandardCharsets.UTF_8) : Base64.decode(call.getString("body", ""), Base64.DEFAULT);
        pending.answer(id, call.getInt("status", 200), call.getString("contentType", "application/json"), body);
        call.resolve();
    }

    private void acceptLoop() {
        ServerSocket s = server;
        while (s != null && !s.isClosed()) {
            try {
                Socket socket = s.accept();
                Thread t = new Thread(() -> handle(socket), "localhost-conn");
                t.setDaemon(true);
                t.start();
            } catch (IOException e) {
                return;
            }
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream line = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') line.write(c);
        }
        return line.toString("UTF-8");
    }

    /** One connection, several requests in a row (keep-alive) - a new TCP connection per request
     * made the first full sync 12x slower than from the laptop (spike, 2026-11-07). */
    private void handle(Socket socket) {
        try (Socket sock = socket) {
            sock.setTcpNoDelay(true);
            sock.setSoTimeout(90_000);
            InputStream in = new BufferedInputStream(sock.getInputStream(), 65536);
            OutputStream out = new java.io.BufferedOutputStream(sock.getOutputStream(), 65536);
            java.net.InetAddress peer = sock.getInetAddress();
            String remote = peer == null ? null : peer.getHostAddress();
            while (true) {
                String requestLine = readLine(in);
                if (requestLine.isEmpty()) return;
                String[] parts = requestLine.split(" ");
                if (parts.length < 2) return;
                boolean keepAlive = serve(parts[0], parts[1], in, out, remote);
                out.flush();
                if (!keepAlive) return;
            }
        } catch (Exception ignored) {
        }
    }

    /** Answers one request; true when the connection stays open for the next. */
    private boolean serve(String method, String target, InputStream in, OutputStream out, String remote) throws IOException, InterruptedException {
        Map<String, String> headers = new HashMap<>();
        String line;
        while (!(line = readLine(in)).isEmpty()) {
            int colon = line.indexOf(':');
            if (colon > 0) headers.put(line.substring(0, colon).trim().toLowerCase(Locale.ROOT), line.substring(colon + 1).trim());
        }
        int length = Integer.parseInt(headers.getOrDefault("content-length", "0"));
        boolean keepAlive = !"close".equalsIgnoreCase(headers.get("connection"));
        String origin = headers.get("origin");
        if (origin != null && allowedOrigins.contains(origin)) {
            String asked = headers.get("access-control-request-headers");
            // PouchDB fetches with `credentials: 'include'`: the browser then needs the explicit allowance as well.
            corsHeaders.set("Access-Control-Allow-Origin: " + origin + "\r\nAccess-Control-Allow-Credentials: true\r\nVary: Origin\r\n"
                    + "Access-Control-Allow-Methods: GET, HEAD, PUT, POST, DELETE, PATCH, OPTIONS\r\n"
                    + "Access-Control-Allow-Headers: " + (asked != null ? asked : "Authorization, Content-Type") + "\r\n"
                    + "Access-Control-Max-Age: 600\r\n");
        } else {
            corsHeaders.set("");
        }
        // The browser's preflight: answered at once, with no body and no login.
        if (method.equals("OPTIONS")) {
            write(out, 204, "text/plain", new byte[0], keepAlive);
            return keepAlive;
        }
        String path = target.contains("?") ? target.substring(0, target.indexOf('?')) : target;
        String query = target.contains("?") ? target.substring(target.indexOf('?') + 1) : "";
        java.util.regex.Matcher audio = AUDIO.matcher(path);
        if (audio.matches()) return serveAudio(method, audio.group(1), audio.group(2), length, in, out, keepAlive, remote);
        if (path.equals("/app/stageboard.apk")) return serveOwnApk(method, length, in, out, keepAlive);
        byte[] body = new byte[length];
        int read = 0;
        while (read < length) {
            int n = in.read(body, read, length - read);
            if (n < 0) break;
            read += n;
        }

        // The clock, natively - the cleanest time this device has.
        if (path.equals("/time")) {
            String answer = "{\"serverTime\":" + (System.currentTimeMillis() + clockOffsetMs)
                    + ",\"hostId\":\"" + jsonEscape(hostId) + "\",\"epoch\":" + epoch + ",\"active\":" + active
                    + (protocol > 0 ? ",\"protocol\":" + protocol + ",\"minPlayerProtocol\":" + minPlayerProtocol : "") + "}";
            write(out, 200, "application/json", answer.getBytes(StandardCharsets.UTF_8), keepAlive);
            return keepAlive;
        }
        // Who this host is - the Host reads the fingerprint here when the admin names the tablet (#914).
        if (path.equals("/host/info")) {
            String address = lanAddress();
            String cert;
            try {
                cert = fingerprint();
            } catch (Exception e) {
                write(out, 500, "application/json", "{\"error\":\"certificate\"}".getBytes(StandardCharsets.UTF_8), keepAlive);
                return keepAlive;
            }
            String answer = "{\"lanIp\":" + (address == null ? "null" : "\"" + jsonEscape(address) + "\"")
                    + ",\"port\":" + listenPort + ",\"hostname\":\"stageboard.local\",\"certFingerprint\":\"" + jsonEscape(cert) + "\"}";
            write(out, 200, "application/json", answer.getBytes(StandardCharsets.UTF_8), keepAlive);
            return keepAlive;
        }
        String authorization = headers.get("authorization");
        java.util.regex.Matcher live = LIVE.matcher(path);
        if (live.matches()) {
            // A passive backup serves no band: only once the app says this host has taken over - or for a band it
            // founded itself (#962), which no lease decides.
            if (!active && !servedBands.contains(live.group(1))) {
                write(out, 503, "application/json", "{\"error\":\"passive\",\"reason\":\"This host is the backup and is not serving the band.\"}".getBytes(StandardCharsets.UTF_8), keepAlive);
                return keepAlive;
            }
            // The app checks the login once, then the channel runs natively. Only a push needs it: a page opens
            // the stream with EventSource, which cannot send a login - the Host's stream is open too.
            String band = "stageboard-" + live.group(1);
            String key = band + "\n" + authorization;
            Long until = allowed.get(key);
            if (live.group(3).equals("push") && (until == null || until < System.currentTimeMillis())) {
                PendingRequests.Pending check = ask("GET", "/_host-login/" + band, "", "", authorization, new byte[0], remote);
                if (check.status != 200) {
                    write(out, 401, "application/json", "{\"error\":\"unauthorized\"}".getBytes(StandardCharsets.UTF_8), keepAlive);
                    return keepAlive;
                }
                allowed.put(key, System.currentTimeMillis() + REMEMBER_MS);
            }
            return relay(live.group(1) + "/" + live.group(2), live.group(3), method, body, out, keepAlive);
        }

        PendingRequests.Pending p = ask(method, path, query, headers.getOrDefault("content-type", ""), authorization, body, remote);
        write(out, p.status, p.contentType, p.body, keepAlive);
        return keepAlive;
    }

    private java.io.File tracksDir() {
        java.io.File dir = new java.io.File(getContext().getFilesDir(), "host-tracks");
        if (!dir.isDirectory()) dir.mkdirs();
        return dir;
    }

    /** A track's file name: `<variant>~<track>`, with `@<rev>` once the file was replaced under the same id (sync-host `trackKey`). */
    private static String trackFileName(String variantId, String trackId, int rev) {
        return variantId + "~" + trackId + (rev > 0 ? "@" + rev : "");
    }

    /** The revision in a file name of this track, or -1 when the file is another track's. */
    private static int revOf(String name, String variantId, String trackId) {
        String base = variantId + "~" + trackId;
        if (name.equals(base)) return 0;
        if (!name.startsWith(base + "@")) return -1;
        try {
            return Integer.parseInt(name.substring(base.length() + 1));
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    /** The held file of the track in its newest revision, or null. */
    private java.io.File newestTrack(String variantId, String trackId) {
        java.io.File best = null;
        int bestRev = -1;
        String[] names = tracksDir().list();
        if (names == null) return null;
        for (String name : names) {
            int rev = revOf(name, variantId, trackId);
            if (rev > bestRev) {
                bestRev = rev;
                best = new java.io.File(tracksDir(), name);
            }
        }
        return best;
    }

    private void removeTrackFiles(String variantId, String trackId, String keep) {
        String[] names = tracksDir().list();
        if (names == null) return;
        for (String name : names) {
            if (revOf(name, variantId, trackId) >= 0 && !name.equals(keep)) new java.io.File(tracksDir(), name).delete();
        }
    }

    /** `/audio/:variantId/:trackId` - the same answers as sync-host's routes, from files: GET (and HEAD) the newest revision, PUT
     * an upload (straight from the socket into a file, never whole in memory), DELETE every file of the track. */
    private boolean serveAudio(String method, String rawVariant, String rawTrack, int length, InputStream in, OutputStream out, boolean keepAlive, String remote) throws IOException, InterruptedException {
        String variantId = java.net.URLDecoder.decode(rawVariant, "UTF-8");
        String trackId = java.net.URLDecoder.decode(rawTrack, "UTF-8");
        java.io.File staged = null;
        if (method.equals("PUT") && audioServing && SAFE_AUDIO_ID.matcher(variantId).matches() && SAFE_AUDIO_ID.matcher(trackId).matches()) {
            staged = new java.io.File(tracksDir(), "." + variantId + "~" + trackId + "." + System.nanoTime() + ".part");
            try (java.io.FileOutputStream file = new java.io.FileOutputStream(staged)) {
                copy(in, file, length);
            } catch (IOException e) {
                staged.delete();
                throw e;
            }
        } else {
            skip(in, length);
        }
        if (!audioServing) {
            if (staged != null) staged.delete();
            write(out, 503, "application/json", "{\"error\":\"passive\",\"reason\":\"This host is the backup and is not serving the band.\"}".getBytes(StandardCharsets.UTF_8), keepAlive);
            return keepAlive;
        }
        if (!SAFE_AUDIO_ID.matcher(variantId).matches() || !SAFE_AUDIO_ID.matcher(trackId).matches()) {
            write(out, 400, "application/json", "{\"status\":\"error\",\"message\":\"Invalid variantId or trackId\"}".getBytes(StandardCharsets.UTF_8), keepAlive);
            return keepAlive;
        }
        if (method.equals("GET") || method.equals("HEAD")) {
            java.io.File file;
            synchronized (trackLock) {
                file = newestTrack(variantId, trackId);
            }
            java.io.FileInputStream source = null;
            try {
                if (file != null) source = new java.io.FileInputStream(file);
            } catch (java.io.FileNotFoundException e) {
                source = null; // replaced a moment ago: as if it were not there
            }
            if (source == null) {
                write(out, 404, "application/json", "{\"status\":\"error\",\"message\":\"Track not found\"}".getBytes(StandardCharsets.UTF_8), keepAlive);
                return keepAlive;
            }
            try (java.io.FileInputStream src = source) {
                long size = src.getChannel().size();
                out.write(("HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: " + size + "\r\n" + corsHeaders.get()
                        + "Connection: " + (keepAlive ? "keep-alive" : "close") + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                if (method.equals("GET")) copy(src, out, size);
                out.flush();
            }
            return keepAlive;
        }
        if (method.equals("PUT")) {
            // The revision the band's song list names for the track (if any) - the app holds the band; a small question, no bytes.
            PendingRequests.Pending asked = ask("GET", "/_track-revision/" + variantId + "/" + trackId, "", "", null, new byte[0], remote);
            java.util.regex.Matcher m = REV.matcher(new String(asked.body, StandardCharsets.UTF_8));
            int rev = asked.status == 200 && m.find() ? Integer.parseInt(m.group(1)) : 0;
            String name = trackFileName(variantId, trackId, rev);
            synchronized (trackLock) {
                java.io.File target = new java.io.File(tracksDir(), name);
                if (target.exists()) target.delete();
                if (!staged.renameTo(target)) {
                    staged.delete();
                    write(out, 500, "application/json", "{\"status\":\"error\",\"message\":\"The track could not be stored\"}".getBytes(StandardCharsets.UTF_8), keepAlive);
                    return keepAlive;
                }
                removeTrackFiles(variantId, trackId, name);
            }
            write(out, 204, "application/json", new byte[0], keepAlive);
            return keepAlive;
        }
        if (method.equals("DELETE")) {
            synchronized (trackLock) {
                removeTrackFiles(variantId, trackId, null);
            }
            write(out, 204, "application/json", new byte[0], keepAlive);
            return keepAlive;
        }
        write(out, 405, "application/json", "{\"error\":\"method\"}".getBytes(StandardCharsets.UTF_8), keepAlive);
        return keepAlive;
    }

    private static void copy(InputStream from, OutputStream to, long length) throws IOException {
        byte[] buffer = new byte[65536];
        long left = length;
        while (left > 0) {
            int n = from.read(buffer, 0, (int) Math.min(buffer.length, left));
            if (n < 0) throw new IOException("the body ended early");
            to.write(buffer, 0, n);
            left -= n;
        }
    }

    private static void skip(InputStream in, long length) throws IOException {
        byte[] buffer = new byte[8192];
        long left = length;
        while (left > 0) {
            int n = in.read(buffer, 0, (int) Math.min(buffer.length, left));
            if (n < 0) return;
            left -= n;
        }
    }

    /** Hands a request to the app (sync-host and the login check live there) and waits for its answer. */
    private PendingRequests.Pending ask(String method, String path, String query, String contentType, String authorization, byte[] body, String remote) throws InterruptedException {
        // Nobody listens (the app is restarting its host): answered at once instead of held for 75 s (#1062).
        if (!hasListeners("request")) return PendingRequests.restarting();
        PendingRequests.Pending p = new PendingRequests.Pending();
        long id = pending.add(p);
        JSObject req = new JSObject();
        req.put("id", String.valueOf(id));
        req.put("method", method);
        req.put("path", path);
        req.put("query", query);
        req.put("contentType", contentType);
        // The address the connection came from - what the Device Ledger shows; never taken from the client.
        if (remote != null) req.put("remoteAddress", remote);
        if (authorization != null) req.put("authorization", authorization);
        // JSON as text through the bridge, only binary as Base64.
        if (contentType.isEmpty() || contentType.contains("json")) req.put("text", new String(body, StandardCharsets.UTF_8));
        else req.put("body", Base64.encodeToString(body, Base64.NO_WRAP));
        notifyListeners("request", req);
        return pending.await(id, p, 75_000);
    }

    /** One event to every open stream of the channel; a stream that cannot be written to is dropped. */
    private void broadcast(String channel, byte[] event) {
        for (OutputStream sub : streams.getOrDefault(channel, java.util.Collections.emptySet())) {
            try {
                synchronized (sub) {
                    sub.write(event);
                    sub.flush();
                }
            } catch (IOException e) {
                streams.get(channel).remove(sub);
            }
        }
    }

    /** A live channel: GET …/stream stays open and gets every push as an SSE event; POST …/push
     * goes to all of them at once. */
    private boolean relay(String channel, String kind, String method, byte[] body, OutputStream out, boolean keepAlive) throws IOException, InterruptedException {
        // Presence is only read: the app publishes it, no device pushes to it.
        if (kind.equals("push") && method.equals("POST") && !channel.endsWith("/presence")) {
            broadcast(channel, ("data: " + new String(body, StandardCharsets.UTF_8) + "\n\n").getBytes(StandardCharsets.UTF_8));
            write(out, 204, "application/json", new byte[0], keepAlive);
            return keepAlive;
        }
        if (kind.equals("stream") && method.equals("GET")) {
            out.write(("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: keep-alive\r\n" + corsHeaders.get() + "\r\n: open\n\n").getBytes(StandardCharsets.UTF_8));
            out.flush();
            streams.computeIfAbsent(channel, k -> ConcurrentHashMap.newKeySet()).add(out);
            // A channel that sends its whole state hands a new stream that state at once.
            String snapshot = snapshots.get(channel);
            if (snapshot != null) {
                synchronized (out) {
                    out.write(("data: " + snapshot + "\n\n").getBytes(StandardCharsets.UTF_8));
                    out.flush();
                }
            }
            // Hold the connection; a comment every 15 s keeps it alive and notices when it is gone.
            try {
                while (true) {
                    Thread.sleep(15_000);
                    synchronized (out) {
                        out.write(": ping\n\n".getBytes(StandardCharsets.UTF_8));
                        out.flush();
                    }
                }
            } catch (IOException e) {
                streams.get(channel).remove(out);
            }
            return false;
        }
        write(out, 405, "application/json", "{\"error\":\"method\"}".getBytes(StandardCharsets.UTF_8), keepAlive);
        return keepAlive;
    }

    private static String jsonEscape(String text) {
        if (text == null) return "";
        StringBuilder out = new StringBuilder(text.length() + 8);
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c == '"' || c == '\\') out.append('\\').append(c);
            else if (c < 0x20) out.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
            else out.append(c);
        }
        return out.toString();
    }

    private void write(OutputStream out, int status, String contentType, byte[] body, boolean keepAlive) throws IOException {
        String head = "HTTP/1.1 " + status + " " + (status < 400 ? "OK" : "Error") + "\r\n"
                + "Content-Type: " + contentType + "\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + corsHeaders.get()
                + "Connection: " + (keepAlive ? "keep-alive" : "close") + "\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.UTF_8));
        out.write(body);
        out.flush();
    }

    /**
     * The tablet's own certificate (docs/25 §6c): made once, the key stays in the Android keystore
     * and never leaves the device. Every tablet of the band trusts exactly this certificate - by its
     * fingerprint in the band data (`hosts:<device>`), like the Host's at pairing.
     */
    private static final String KEY_ALIAS = "stageboard-host";

    private KeyStore keyStore() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(KEY_ALIAS)) {
            KeyPairGenerator gen = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
            long now = System.currentTimeMillis();
            gen.initialize(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_NONE)
                    .setCertificateSubject(new X500Principal("CN=StageBoard Tablet"))
                    .setCertificateSerialNumber(BigInteger.valueOf(now))
                    .setCertificateNotBefore(new Date(now - 24L * 3600_000))
                    .setCertificateNotAfter(new Date(now + 20L * 365 * 24 * 3600_000))
                    .build());
            gen.generateKeyPair();
        }
        return ks;
    }

    private SSLContext tlsContext() throws Exception {
        KeyManagerFactory kmf = KeyManagerFactory.getInstance("X509");
        kmf.init(keyStore(), null);
        SSLContext ctx = SSLContext.getInstance("TLS");
        ctx.init(kmf.getKeyManagers(), null, null);
        return ctx;
    }

    /** SHA-256 of the certificate - lowercase hex, no separators, like the Host's. */
    private String fingerprint() throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(keyStore().getCertificate(KEY_ALIAS).getEncoded());
        StringBuilder hex = new StringBuilder();
        for (byte b : digest) hex.append(String.format(Locale.ROOT, "%02x", b));
        return hex.toString();
    }

    /** This device's Wi-Fi address - where the band's devices reach its host. */
    private static String lanAddress() {
        try {
            for (NetworkInterface nif : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (InetAddress a : Collections.list(nif.getInetAddresses())) {
                    if (a.getAddress().length == 4 && !a.isLoopbackAddress()) return a.getHostAddress();
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }
}
