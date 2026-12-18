package de.stageboard.app;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.ScanResult;
import android.net.wifi.SoftApConfiguration;
import android.net.wifi.WifiConfiguration;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.net.wifi.WifiNetworkSpecifier;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.HashMap;
import java.util.Map;

/**
 * The network page (#1133, docs/39 layer 1): what the device is connected to, the Wi-Fi networks around, Android's Wi-Fi panel as an
 * overlay, joining a band hotspot (only with the system's confirmation), and a local-only hotspot for the band - no internet, name and
 * password chosen by Android per start. Nothing is changed behind the person's back.
 */
@CapacitorPlugin(
    name = "Network",
    permissions = {
        // The network name and scanning need location on every version; the local-only hotspot needs "nearby Wi-Fi devices" from 13.
        @Permission(alias = "wifi", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "nearby", strings = { "android.permission.NEARBY_WIFI_DEVICES" }),
    }
)
public class NetworkPlugin extends Plugin {
    private WifiManager.LocalOnlyHotspotReservation hotspot;
    private String hotspotSsid;
    private String hotspotPassword;
    /** The network the app stays on (#1087): a band hotspot by name, or the cable. The request stays while the app stays - Android binds
     * again by itself when the network comes back. */
    private ConnectivityManager.NetworkCallback joined;
    /** "wifi" or "ethernet" while a request is active. */
    private String stayKind;
    /** The hotspot's name while staying on one; set as long as the request runs, also while the network is gone. */
    private String staySsid;
    /** The app's traffic runs over the chosen network right now. */
    private boolean stayBound;
    /** Where the choice is kept, so the app takes the network again after it was restarted (localStorage can lose a late write). */
    private static final String STAY_PREFS = "network-stay";

    @Override
    public void load() {
        // The kept choice is taken again at once, before the page has loaded.
        android.content.SharedPreferences prefs = getContext().getSharedPreferences(STAY_PREFS, Context.MODE_PRIVATE);
        String kind = prefs.getString("kind", null);
        ConnectivityManager cm = connectivity();
        if (kind == null || cm == null) return;
        if ("ethernet".equals(kind)) {
            stay(cm, ethernetRequest(), "ethernet", null, null);
        } else if ("wifi".equals(kind) && Build.VERSION.SDK_INT >= 29) {
            String ssid = prefs.getString("ssid", null);
            if (ssid != null) stay(cm, wifiRequest(ssid, prefs.getString("password", null)), "wifi", ssid, null);
        }
    }

    private void keepChoice(String kind, String ssid, String password) {
        android.content.SharedPreferences.Editor edit = getContext().getSharedPreferences(STAY_PREFS, Context.MODE_PRIVATE).edit().clear();
        if (kind != null) edit.putString("kind", kind).putString("ssid", ssid).putString("password", password);
        edit.apply();
    }

    private WifiManager wifi() {
        return (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
    }

    private ConnectivityManager connectivity() {
        return (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
    }

    private String[] aliases() {
        return Build.VERSION.SDK_INT >= 33 ? new String[] { "wifi", "nearby" } : new String[] { "wifi" };
    }

    private boolean permitted() {
        for (String alias : aliases()) if (getPermissionState(alias) != PermissionState.GRANTED) return false;
        return true;
    }

    /** Asks for the permissions the method needs, then runs it; rejected with "permission" when denied. */
    private boolean ensurePermission(PluginCall call) {
        if (permitted()) return true;
        requestPermissionForAliases(aliases(), call, "afterPermission");
        return false;
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (!permitted()) {
            call.reject("permission");
            return;
        }
        switch (call.getMethodName()) {
            case "scan": scan(call); break;
            case "startHotspot": startHotspot(call); break;
            case "startDirectGroup": startDirectGroup(call); break;
            default: call.reject("unknown");
        }
    }

    private static String unquote(String ssid) {
        if (ssid == null || ssid.equals(WifiManager.UNKNOWN_SSID)) return null;
        return ssid.length() >= 2 && ssid.startsWith("\"") && ssid.endsWith("\"") ? ssid.substring(1, ssid.length() - 1) : ssid;
    }

    /** What the device is connected to now: transport, network name (needs the permission on Android 8.1+), signal, internet. */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        ConnectivityManager cm = connectivity();
        Network active = cm == null ? null : cm.getActiveNetwork();
        NetworkCapabilities caps = active == null ? null : cm.getNetworkCapabilities(active);
        String transport = "none";
        if (caps != null) {
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) transport = "ethernet";
            else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) transport = "wifi";
            else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) transport = "cellular";
            else transport = "other";
        }
        ret.put("transport", transport);
        ret.put("internet", caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED));
        WifiManager wm = wifi();
        WifiInfo info = wm == null ? null : wm.getConnectionInfo();
        boolean onWifi = info != null && info.getNetworkId() != -1;
        ret.put("ssid", onWifi ? unquote(info.getSSID()) : null);
        ret.put("signal", onWifi ? WifiManager.calculateSignalLevel(info.getRssi(), 5) : null);
        ret.put("wifiOn", wm != null && wm.isWifiEnabled());
        ret.put("permitted", permitted());
        ret.put("locationOn", locationOn());
        // Joining a hotspot so the app stays on it needs Android 10; before, the system's Wi-Fi settings do it.
        ret.put("canJoin", Build.VERSION.SDK_INT >= 29);
        if (hotspot != null) {
            JSObject h = new JSObject();
            h.put("ssid", hotspotSsid);
            h.put("password", hotspotPassword);
            ret.put("hotspot", h);
        }
        ret.put("joined", stayBound && "wifi".equals(stayKind) ? staySsid : null);
        ret.put("staying", stayKind);
        ret.put("staySsid", staySsid);
        ret.put("stayBound", stayBound);
        ret.put("ethernetAvailable", ethernetAvailable(cm));
        ret.put("hotspotMdns", HotspotMdns.get().note);
        call.resolve(ret);
    }

    /** The Wi-Fi networks around, strongest first, one entry per name. Android throttles scans: an older result is returned then. */
    @PluginMethod
    public void scan(PluginCall call) {
        if (!ensurePermission(call)) return;
        WifiManager wm = wifi();
        if (wm == null) {
            call.reject("no wifi");
            return;
        }
        Context context = getContext().getApplicationContext();
        Handler main = new Handler(Looper.getMainLooper());
        final boolean[] done = { false };
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent intent) {
                finish();
            }

            void finish() {
                if (done[0]) return;
                done[0] = true;
                try {
                    context.unregisterReceiver(this);
                } catch (IllegalArgumentException ignored) {
                    // Already gone.
                }
                call.resolve(results(wm));
            }
        };
        context.registerReceiver(receiver, new IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION));
        @SuppressWarnings("deprecation") boolean started = wm.startScan();
        // Throttled or slow: answer with what Android has after a while.
        main.postDelayed(() -> {
            if (!done[0]) {
                done[0] = true;
                try {
                    context.unregisterReceiver(receiver);
                } catch (IllegalArgumentException ignored) {
                    // Already gone.
                }
                call.resolve(results(wm));
            }
        }, started ? 8000 : 0);
    }

    private static JSObject results(WifiManager wm) {
        Map<String, ScanResult> best = new HashMap<>();
        for (ScanResult r : wm.getScanResults()) {
            if (r.SSID == null || r.SSID.isEmpty()) continue;
            ScanResult known = best.get(r.SSID);
            if (known == null || r.level > known.level) best.put(r.SSID, r);
        }
        JSArray list = new JSArray();
        best.values().stream().sorted((a, b) -> b.level - a.level).forEach((r) -> {
            JSObject n = new JSObject();
            n.put("ssid", r.SSID);
            n.put("signal", WifiManager.calculateSignalLevel(r.level, 5));
            n.put("secure", r.capabilities != null && (r.capabilities.contains("WPA") || r.capabilities.contains("WEP") || r.capabilities.contains("SAE")));
            list.put(n);
        });
        JSObject ret = new JSObject();
        ret.put("networks", list);
        return ret;
    }

    /** Without location switched on Android names no network and lists none (before Android 13 always, after for the network name). */
    private boolean locationOn() {
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return false;
        if (Build.VERSION.SDK_INT >= 28) return lm.isLocationEnabled();
        return lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    /** Android's Wi-Fi panel over the app (Android 10+), the Wi-Fi settings before. */
    @PluginMethod
    public void openWifiPanel(PluginCall call) {
        Intent intent = new Intent(Build.VERSION.SDK_INT >= 29 ? Settings.Panel.ACTION_WIFI : Settings.ACTION_WIFI_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    /**
     * A local-only hotspot for the band: Android picks name and password, no internet goes through it. It lives while the app holds it
     * (and Android may end it, e.g. when the system hotspot starts) - "stopped" is reported then.
     */
    @PluginMethod
    public void startHotspot(PluginCall call) {
        if (!ensurePermission(call)) return;
        if (hotspot != null) {
            call.resolve(hotspotInfo());
            return;
        }
        WifiManager wm = wifi();
        if (wm == null) {
            call.reject("no wifi");
            return;
        }
        final boolean wifiWasOn = wm.isWifiEnabled();
        try {
            wm.startLocalOnlyHotspot(new WifiManager.LocalOnlyHotspotCallback() {
                @Override public void onStarted(WifiManager.LocalOnlyHotspotReservation reservation) {
                    hotspot = reservation;
                    if (Build.VERSION.SDK_INT >= 30) {
                        SoftApConfiguration config = reservation.getSoftApConfiguration();
                        hotspotSsid = config.getSsid();
                        hotspotPassword = config.getPassphrase();
                    } else {
                        @SuppressWarnings("deprecation") WifiConfiguration config = reservation.getWifiConfiguration();
                        hotspotSsid = config == null ? null : config.SSID;
                        hotspotPassword = config == null ? null : config.preSharedKey;
                    }
                    call.resolve(hotspotInfo());
                    answerOnHotspot(0);
                }

                @Override public void onStopped() {
                    hotspot = null;
                    HotspotMdns.get().stop();
                    notifyListeners("hotspotStopped", new JSObject());
                }

                @Override public void onFailed(int reason) {
                    hotspot = null;
                    // Before Android 10 a device without Wi-Fi and hotspot at once switches its Wi-Fi off to try (measured on the Fire,
                    // which then has no hotspot at all): it gets its Wi-Fi back.
                    if (wifiWasOn && Build.VERSION.SDK_INT < 29) {
                        @SuppressWarnings("deprecation") boolean ignored = wm.setWifiEnabled(true);
                    }
                    // 1 no channel, 2 generic, 3 incompatible mode (e.g. the system hotspot is on), 4 tethering disallowed.
                    call.reject("hotspot failed: " + reason, String.valueOf(reason));
                }
            }, new Handler(Looper.getMainLooper()));
        } catch (IllegalStateException e) {
            // Already one for this app, or Wi-Fi in a state that cannot host it.
            call.reject("hotspot: " + e.getMessage());
        } catch (SecurityException e) {
            call.reject("permission");
        }
    }

    private JSObject hotspotInfo() {
        JSObject ret = new JSObject();
        ret.put("ssid", hotspotSsid);
        ret.put("password", hotspotPassword);
        return ret;
    }

    /**
     * Android's NSD neither announces nor listens on the hotspot's own interface (measured on the Xiaomi phone): the small responder does
     * it there. The interface is the one with an IPv4 address that no network of this device uses - it may come up a moment after
     * onStarted, so it is looked for a few times.
     */
    private void answerOnHotspot(int attempt) {
        if (hotspot == null && !directGroup) return;
        java.util.Set<String> clientOf = new java.util.HashSet<>();
        ConnectivityManager cm = connectivity();
        if (cm != null) {
            for (Network n : cm.getAllNetworks()) {
                android.net.LinkProperties lp = cm.getLinkProperties(n);
                if (lp != null && lp.getInterfaceName() != null) clientOf.add(lp.getInterfaceName());
            }
        }
        try {
            // A hotspot interface by its name first (ap0, swlan0, softap0 - some phones list it among their networks too), else a
            // wlan interface no network of this device uses.
            java.util.List<java.net.NetworkInterface> candidates = new java.util.ArrayList<>();
            for (java.net.NetworkInterface nif : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) {
                if (!nif.isUp() || nif.isLoopback()) continue;
                String name = nif.getName();
                if (name.startsWith("ap") || name.startsWith("swlan") || name.startsWith("softap") || (directGroup && name.startsWith("p2p"))) candidates.add(0, nif);
                else if (name.startsWith("wlan") && !clientOf.contains(name)) candidates.add(nif);
            }
            for (java.net.NetworkInterface nif : candidates) {
                for (java.net.InterfaceAddress ia : nif.getInterfaceAddresses()) {
                    if (ia.getAddress() instanceof java.net.Inet4Address) {
                        final java.net.NetworkInterface on = nif;
                        final java.net.Inet4Address at = (java.net.Inet4Address) ia.getAddress();
                        final int prefix = ia.getNetworkPrefixLength();
                        // Joining the group touches the network: not on the main thread.
                        new Thread(() -> HotspotMdns.get().start(on, at, prefix), "hotspot-mdns-start").start();
                        return;
                    }
                }
            }
        } catch (Exception e) {
            HotspotMdns.get().note = "interfaces: " + e;
        }
        if (attempt == 0) HotspotMdns.get().note = "looking (client of " + clientOf + ")";
        if (attempt < 10) new Handler(Looper.getMainLooper()).postDelayed(() -> answerOnHotspot(attempt + 1), 1000);
    }

    // --- Spike #1183: a Wi-Fi Direct group with a fixed name, as a band hotspot. Not for merging as is. ---
    private android.net.wifi.p2p.WifiP2pManager p2p;
    private android.net.wifi.p2p.WifiP2pManager.Channel p2pChannel;
    private boolean directGroup;

    private android.net.wifi.p2p.WifiP2pManager.Channel p2pChannel() {
        if (p2p == null) p2p = (android.net.wifi.p2p.WifiP2pManager) getContext().getSystemService(Context.WIFI_P2P_SERVICE);
        if (p2p != null && p2pChannel == null) p2pChannel = p2p.initialize(getContext(), Looper.getMainLooper(), null);
        return p2pChannel;
    }

    @PluginMethod
    public void startDirectGroup(PluginCall call) {
        if (!ensurePermission(call)) return;
        if (Build.VERSION.SDK_INT < 29) {
            call.reject("needs Android 10");
            return;
        }
        String name = call.getString("name");
        String password = call.getString("password");
        String band = call.getString("band", "2");
        if (p2pChannel() == null) {
            call.reject("no wifi direct");
            return;
        }
        android.net.wifi.p2p.WifiP2pConfig config = new android.net.wifi.p2p.WifiP2pConfig.Builder()
            .setNetworkName(name)
            .setPassphrase(password)
            .setGroupOperatingBand("5".equals(band) ? android.net.wifi.p2p.WifiP2pConfig.GROUP_OWNER_BAND_5GHZ
                : "auto".equals(band) ? android.net.wifi.p2p.WifiP2pConfig.GROUP_OWNER_BAND_AUTO : android.net.wifi.p2p.WifiP2pConfig.GROUP_OWNER_BAND_2GHZ)
            .enablePersistentMode(false)
            .build();
        Runnable create = () -> {
            try {
                p2p.createGroup(p2pChannel, config, new android.net.wifi.p2p.WifiP2pManager.ActionListener() {
                    @Override public void onSuccess() {
                        directGroup = true;
                        new Handler(Looper.getMainLooper()).postDelayed(() -> directGroupInfo(call), 1500);
                        answerOnHotspot(0);
                    }
                    @Override public void onFailure(int reason) {
                        // 0 error, 1 p2p unsupported, 2 busy.
                        call.reject("createGroup failed: " + reason, String.valueOf(reason));
                    }
                });
            } catch (SecurityException e) {
                call.reject("permission: " + e.getMessage());
            }
        };
        // A group left over (ours or the system's) is removed first.
        p2p.removeGroup(p2pChannel, new android.net.wifi.p2p.WifiP2pManager.ActionListener() {
            @Override public void onSuccess() { new Handler(Looper.getMainLooper()).postDelayed(create, 500); }
            @Override public void onFailure(int reason) { create.run(); }
        });
    }

    private void directGroupInfo(PluginCall call) {
        try {
            p2p.requestGroupInfo(p2pChannel, group -> {
                JSObject ret = new JSObject();
                if (group != null) {
                    ret.put("ssid", group.getNetworkName());
                    ret.put("password", group.getPassphrase());
                    ret.put("interface", group.getInterface());
                    ret.put("owner", group.isGroupOwner());
                    ret.put("clients", group.getClientList().size());
                    if (Build.VERSION.SDK_INT >= 29) ret.put("frequency", group.getFrequency());
                }
                ret.put("mdns", HotspotMdns.get().note);
                call.resolve(ret);
            });
        } catch (SecurityException e) {
            call.reject("permission: " + e.getMessage());
        }
    }

    @PluginMethod
    public void directGroupStatus(PluginCall call) {
        if (p2pChannel() == null) {
            call.reject("no wifi direct");
            return;
        }
        directGroupInfo(call);
    }

    @PluginMethod
    public void stopDirectGroup(PluginCall call) {
        directGroup = false;
        HotspotMdns.get().stop();
        if (p2pChannel() == null) {
            call.resolve();
            return;
        }
        p2p.removeGroup(p2pChannel, new android.net.wifi.p2p.WifiP2pManager.ActionListener() {
            @Override public void onSuccess() { call.resolve(); }
            @Override public void onFailure(int reason) { call.reject("removeGroup failed: " + reason); }
        });
    }

    @PluginMethod
    public void stopHotspot(PluginCall call) {
        HotspotMdns.get().stop();
        if (hotspot != null) hotspot.close();
        hotspot = null;
        call.resolve();
    }

    /**
     * Joins a band hotspot by name and password (Android 10+): Android asks the person once, then the app - and only the app - uses that
     * network, whatever the system's Wi-Fi does (#1087: it does not wander off to the home Wi-Fi).
     */
    @PluginMethod
    public void join(PluginCall call) {
        String ssid = call.getString("ssid");
        String password = call.getString("password");
        if (ssid == null) {
            call.reject("ssid missing");
            return;
        }
        if (Build.VERSION.SDK_INT < 29) {
            call.reject("unsupported");
            return;
        }
        ConnectivityManager cm = connectivity();
        leave(cm);
        keepChoice("wifi", ssid, password);
        stay(cm, wifiRequest(ssid, password), "wifi", ssid, call);
    }

    @androidx.annotation.RequiresApi(29)
    private static NetworkRequest wifiRequest(String ssid, String password) {
        WifiNetworkSpecifier.Builder spec = new WifiNetworkSpecifier.Builder().setSsid(ssid);
        if (password != null && !password.isEmpty()) spec.setWpa2Passphrase(password);
        return new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .setNetworkSpecifier(spec.build())
            .build();
    }

    private static NetworkRequest ethernetRequest() {
        return new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build();
    }

    /** Stays on the cable (#1087): the app's traffic goes over Ethernet, whatever Android does with Wi-Fi. */
    @PluginMethod
    public void joinEthernet(PluginCall call) {
        ConnectivityManager cm = connectivity();
        if (cm == null) {
            call.reject("no network service");
            return;
        }
        leave(cm);
        keepChoice("ethernet", null, null);
        stay(cm, ethernetRequest(), "ethernet", null, call);
    }

    /**
     * Requests the network and binds the app to it; the call answers on the first bind (or when Android gives up). A request for a named
     * Wi-Fi is not served again once its network was lost - so after a loss the same request is made anew (Android remembers the
     * person's yes for this app and network), until it binds again or the person leaves.
     */
    private void stay(ConnectivityManager cm, NetworkRequest request, String kind, String ssid, PluginCall call) {
        stayKind = kind;
        staySsid = ssid;
        stayBound = false;
        request(cm, request, call);
    }

    private void request(ConnectivityManager cm, NetworkRequest request, PluginCall call) {
        final boolean[] answered = { call == null };
        joined = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network network) {
                if (joined != this) return;
                cm.bindProcessToNetwork(network);
                stayBound = true;
                if (!answered[0]) {
                    answered[0] = true;
                    call.resolve();
                } else {
                    notifyListeners("joinedBack", new JSObject());
                }
            }

            @Override public void onUnavailable() {
                if (joined != this) return;
                if (!answered[0]) {
                    joined = null;
                    stayKind = null;
                    staySsid = null;
                    stayBound = false;
                    keepChoice(null, null, null);
                    answered[0] = true;
                    call.reject("not joined");
                    return;
                }
                // Asked again after a loss and not there yet: keep asking.
                again(cm, request, this);
            }

            @Override public void onLost(Network network) {
                if (joined != this) return;
                cm.bindProcessToNetwork(null);
                stayBound = false;
                notifyListeners("joinedLost", new JSObject());
                again(cm, request, this);
            }
        };
        if ("ethernet".equals(stayKind) && Build.VERSION.SDK_INT >= 26) {
            // No cable within 10 s: say so instead of waiting for one forever.
            cm.requestNetwork(request, joined, 10_000);
        } else {
            cm.requestNetwork(request, joined);
        }
    }

    /** The same request anew, a few seconds after a loss - unless the person left or chose another network meanwhile. */
    private void again(ConnectivityManager cm, NetworkRequest request, ConnectivityManager.NetworkCallback lost) {
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
            if (joined != lost) return;
            try {
                cm.unregisterNetworkCallback(lost);
            } catch (IllegalArgumentException ignored) {
                // Already released by Android.
            }
            request(cm, request, null);
        }, 5_000);
    }

    private static boolean ethernetAvailable(ConnectivityManager cm) {
        if (cm == null) return false;
        for (Network network : cm.getAllNetworks()) {
            NetworkCapabilities caps = cm.getNetworkCapabilities(network);
            if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) return true;
        }
        return false;
    }

    @PluginMethod
    public void leave(PluginCall call) {
        keepChoice(null, null, null);
        leave(connectivity());
        call.resolve();
    }

    private void leave(ConnectivityManager cm) {
        if (joined != null && cm != null) {
            try {
                cm.unregisterNetworkCallback(joined);
            } catch (IllegalArgumentException ignored) {
                // Not registered any more.
            }
            cm.bindProcessToNetwork(null);
        }
        joined = null;
        stayKind = null;
        staySsid = null;
        stayBound = false;
    }
}
