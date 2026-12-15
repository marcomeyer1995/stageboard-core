package de.stageboard.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Iterator;
import java.util.List;
import java.util.Map;

/**
 * Every open app announces itself, and hears the others (#1131, docs/39 layer 2): DNS-SD service `_sbdevice._tcp` with what the page
 * hands over as the TXT record (shared-types `deviceAnnouncement.ts`). Android's own mDNS stack (NsdManager) does the work. The page
 * decides what is said; this only sends it and passes on what it hears ("device", "lost") - nothing here is trusted.
 */
@CapacitorPlugin(name = "DeviceNearby")
public class DeviceNearbyPlugin extends Plugin {
    private static final String SERVICE_TYPE = "_sbdevice._tcp";
    /** DNS-SD needs a port; a device that serves nothing names the discard port. */
    private static final int NO_PORT = 9;

    private NsdManager.RegistrationListener announced;
    private NsdManager.DiscoveryListener watching;
    private final ArrayDeque<Found> toResolve = new ArrayDeque<>();
    private boolean resolving = false;
    /** What was heard and not lost since - sent again when a reloaded page asks to watch while discovery already runs. */
    private final Map<String, JSObject> known = new java.util.HashMap<>();
    /** Which of {@link #known} NSD found (not the hotspot's responder) - reported lost when discovery restarts on another network. */
    private final java.util.Set<String> fromNsd = new java.util.HashSet<>();
    /** The Wi-Fi discovery follows, and the callback that keeps it current. */
    private volatile Network wifiNetwork;
    private ConnectivityManager.NetworkCallback wifiFollower;
    /** Some phones' Wi-Fi drops incoming multicast to save power unless an app holds this while it listens. */
    private WifiManager.MulticastLock multicastLock;
    /** What the band hotspot's own responder hears (#1133) - reported like what NSD finds. */
    private final HotspotMdns.Listener hotspotHeard = new HotspotMdns.Listener() {
        @Override public void found(String label, String address, int port, Map<String, String> pairs) {
            JSObject device = new JSObject();
            device.put("service", label);
            device.put("address", address);
            device.put("port", port);
            JSONObject txt = new JSONObject();
            for (Map.Entry<String, String> e : pairs.entrySet()) {
                try {
                    txt.put(e.getKey(), e.getValue());
                } catch (org.json.JSONException ignored) {
                    // Not ours.
                }
            }
            device.put("txt", txt);
            synchronized (known) {
                known.put(label, device);
            }
            notifyListeners("device", device);
        }

        @Override public void lost(String label) {
            synchronized (known) {
                known.remove(label);
            }
            JSObject lost = new JSObject();
            lost.put("service", label);
            notifyListeners("lost", lost);
        }
    };

    @Override
    public void load() {
        HotspotMdns.get().addListener(hotspotHeard);
    }

    private void holdMulticast(boolean on) {
        try {
            if (on && multicastLock == null) {
                WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wifi == null) return;
                multicastLock = wifi.createMulticastLock("stageboard-nearby");
                multicastLock.setReferenceCounted(false);
                multicastLock.acquire();
            } else if (!on && multicastLock != null) {
                multicastLock.release();
                multicastLock = null;
            }
        } catch (RuntimeException ignored) {
            // Without the lock the device may hear less - the host's list still fills in.
        }
    }

    private NsdManager nsd() {
        return (NsdManager) getContext().getSystemService(Context.NSD_SERVICE);
    }

    /** Announces (again): { name, port?, txt: {key: value} }. A new call replaces the previous announcement - NSD cannot change a TXT in place. */
    @PluginMethod
    public void announce(PluginCall call) {
        NsdManager nsd = nsd();
        if (nsd == null) {
            call.reject("no NSD");
            return;
        }
        stopAnnouncing(nsd);
        NsdServiceInfo info = new NsdServiceInfo();
        info.setServiceName(call.getString("name", "StageBoard"));
        info.setServiceType(SERVICE_TYPE);
        info.setPort(call.getInt("port", NO_PORT));
        JSObject txt = call.getObject("txt", new JSObject());
        Iterator<String> keys = txt.keys();
        Map<String, String> pairs = new java.util.LinkedHashMap<>();
        while (keys.hasNext()) {
            String key = keys.next();
            try {
                info.setAttribute(key, txt.getString(key));
                pairs.put(key, txt.getString(key));
            } catch (IllegalArgumentException tooLong) {
                // A value DNS-SD cannot carry is left out rather than losing the whole announcement.
            }
        }
        // On this device's own band hotspot Android announces nothing: there the small responder does (#1133).
        HotspotMdns.get().setService("device", info.getServiceName(), SERVICE_TYPE, info.getPort(), pairs);
        NsdManager.RegistrationListener listener = new NsdManager.RegistrationListener() {
            @Override public void onServiceRegistered(NsdServiceInfo registered) {}
            @Override public void onRegistrationFailed(NsdServiceInfo failed, int errorCode) {
                synchronized (DeviceNearbyPlugin.this) {
                    if (announced == this) announced = null;
                }
            }
            @Override public void onServiceUnregistered(NsdServiceInfo gone) {}
            @Override public void onUnregistrationFailed(NsdServiceInfo gone, int errorCode) {}
        };
        synchronized (this) {
            announced = listener;
        }
        try {
            nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, listener);
            call.resolve();
        } catch (RuntimeException e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void stopAnnouncing(PluginCall call) {
        stopAnnouncing(nsd());
        HotspotMdns.get().removeService("device");
        call.resolve();
    }

    private synchronized void stopAnnouncing(NsdManager nsd) {
        if (announced == null || nsd == null) return;
        try {
            nsd.unregisterService(announced);
        } catch (IllegalArgumentException ignored) {
            // Never registered (failed) - nothing to take back.
        }
        announced = null;
    }

    /**
     * Starts listening; every resolved announcement arrives as a "device" event, a vanished one as "lost". NSD's discovery stays on the
     * network it started on - after the device joins another Wi-Fi (the band hotspot) it hears nothing new there and later hands out
     * addresses of the old one. So discovery follows the Wi-Fi: a new one restarts it, and what the old one found is reported lost.
     */
    @PluginMethod
    public void watch(PluginCall call) {
        NsdManager nsd = nsd();
        if (nsd == null) {
            call.reject("no NSD");
            return;
        }
        synchronized (this) {
            if (watching != null) {
                // The page was reloaded: discovery runs on, but the new page has not heard what was found before.
                synchronized (known) {
                    for (JSObject device : known.values()) notifyListeners("device", device);
                }
                call.resolve();
                return;
            }
        }
        holdMulticast(true);
        followWifi();
        try {
            startDiscovery(nsd);
            call.resolve();
        } catch (RuntimeException e) {
            call.reject(e.getMessage());
        }
    }

    private synchronized void startDiscovery(NsdManager nsd) {
        NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
            @Override public void onDiscoveryStarted(String serviceType) {}
            @Override public void onDiscoveryStopped(String serviceType) {}
            @Override public void onStartDiscoveryFailed(String serviceType, int errorCode) {
                synchronized (DeviceNearbyPlugin.this) {
                    if (watching == this) watching = null;
                }
            }
            @Override public void onStopDiscoveryFailed(String serviceType, int errorCode) {}
            @Override public void onServiceFound(NsdServiceInfo info) {
                if (!current(this)) return;
                synchronized (toResolve) {
                    toResolve.add(new Found(info, this));
                }
                resolveNext();
            }
            @Override public void onServiceLost(NsdServiceInfo info) {
                if (!current(this)) return;
                lose(info.getServiceName());
            }
        };
        watching = listener;
        Network on = wifiNetwork;
        try {
            if (on != null && Build.VERSION.SDK_INT >= 33) {
                nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, on, Runnable::run, listener);
            } else {
                nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener);
            }
        } catch (RuntimeException e) {
            watching = null;
            throw e;
        }
    }

    private synchronized boolean current(NsdManager.DiscoveryListener listener) {
        return watching == listener;
    }

    private void lose(String service) {
        synchronized (known) {
            known.remove(service);
            fromNsd.remove(service);
        }
        JSObject lost = new JSObject();
        lost.put("service", service);
        notifyListeners("lost", lost);
    }

    /** Stops the running discovery and reports what it found as lost - what the hotspot's responder heard stays. */
    private void stopDiscovery(NsdManager nsd) {
        synchronized (this) {
            if (watching != null && nsd != null) {
                try {
                    nsd.stopServiceDiscovery(watching);
                } catch (IllegalArgumentException ignored) {
                    // Discovery never started - nothing to stop.
                }
            }
            watching = null;
        }
        synchronized (toResolve) {
            toResolve.clear();
        }
        List<String> gone;
        synchronized (known) {
            gone = new java.util.ArrayList<>(fromNsd);
        }
        for (String service : gone) lose(service);
    }

    /** Watches which Wi-Fi the device is on (with or without internet) and restarts discovery when it changes. */
    private void followWifi() {
        if (wifiFollower != null) return;
        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return;
        NetworkRequest request = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build();
        wifiFollower = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network network) {
                if (network.equals(wifiNetwork)) return;
                wifiNetwork = network;
                restartDiscovery();
            }

            @Override public void onLost(Network network) {
                if (!network.equals(wifiNetwork)) return;
                wifiNetwork = null;
                restartDiscovery();
            }
        };
        try {
            cm.registerNetworkCallback(request, wifiFollower);
        } catch (RuntimeException e) {
            // Without it discovery stays where it started - as before.
            wifiFollower = null;
        }
    }

    private void unfollowWifi() {
        if (wifiFollower == null) return;
        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        try {
            if (cm != null) cm.unregisterNetworkCallback(wifiFollower);
        } catch (IllegalArgumentException ignored) {
            // Not registered any more.
        }
        wifiFollower = null;
        wifiNetwork = null;
    }

    private void restartDiscovery() {
        NsdManager nsd = nsd();
        synchronized (this) {
            if (watching == null || nsd == null) return;
        }
        stopDiscovery(nsd);
        try {
            startDiscovery(nsd);
        } catch (RuntimeException ignored) {
            // The next network change, or the page watching again, starts it.
        }
    }

    @PluginMethod
    public void unwatch(PluginCall call) {
        unfollowWifi();
        stopDiscovery(nsd());
        synchronized (known) {
            known.clear();
            fromNsd.clear();
        }
        holdMulticast(false);
        call.resolve();
    }

    /** A service NSD found, and the discovery that found it - a resolve that finishes after a restart is dropped. */
    private static final class Found {
        final NsdServiceInfo info;
        final NsdManager.DiscoveryListener by;

        Found(NsdServiceInfo info, NsdManager.DiscoveryListener by) {
            this.info = info;
            this.by = by;
        }
    }

    /** NsdManager resolves one service at a time before Android 14 - resolve them in turn. */
    private void resolveNext() {
        Found next;
        synchronized (toResolve) {
            if (resolving || toResolve.isEmpty()) return;
            next = toResolve.poll();
            resolving = true;
        }
        NsdManager nsd = nsd();
        if (nsd == null) return;
        final Found found = next;
        nsd.resolveService(found.info, new NsdManager.ResolveListener() {
            @Override
            public void onResolveFailed(NsdServiceInfo info, int errorCode) {
                done();
            }

            @Override
            public void onServiceResolved(NsdServiceInfo info) {
                if (!current(found.by) || !onCurrentWifi(info)) {
                    done();
                    return;
                }
                JSObject device = new JSObject();
                device.put("service", info.getServiceName());
                device.put("address", ipv4(info));
                device.put("port", info.getPort());
                JSONObject txt = new JSONObject();
                for (Map.Entry<String, byte[]> entry : info.getAttributes().entrySet()) {
                    try {
                        txt.put(entry.getKey(), entry.getValue() == null ? "" : new String(entry.getValue(), StandardCharsets.UTF_8));
                    } catch (org.json.JSONException ignored) {
                        // A key JSON cannot hold - not ours.
                    }
                }
                device.put("txt", txt);
                synchronized (known) {
                    known.put(info.getServiceName(), device);
                    fromNsd.add(info.getServiceName());
                }
                notifyListeners("device", device);
                done();
            }

            private void done() {
                synchronized (toResolve) {
                    resolving = false;
                }
                resolveNext();
            }
        });
    }

    /** Where Android says which network an answer came from (13+), one from another network than the Wi-Fi followed is old. */
    private boolean onCurrentWifi(NsdServiceInfo info) {
        if (Build.VERSION.SDK_INT < 33) return true;
        Network on = wifiNetwork;
        Network from = info.getNetwork();
        return on == null || from == null || on.equals(from);
    }

    private static String ipv4(NsdServiceInfo info) {
        if (Build.VERSION.SDK_INT >= 34) {
            List<InetAddress> addresses = info.getHostAddresses();
            for (InetAddress address : addresses) if (address instanceof Inet4Address) return address.getHostAddress();
            return null;
        }
        @SuppressWarnings("deprecation")
        InetAddress host = info.getHost();
        return host instanceof Inet4Address ? host.getHostAddress() : null;
    }

    @Override
    protected void handleOnDestroy() {
        NsdManager nsd = nsd();
        stopAnnouncing(nsd);
        HotspotMdns.get().removeListener(hotspotHeard);
        HotspotMdns.get().removeService("device");
        unfollowWifi();
        stopDiscovery(nsd);
        synchronized (known) {
            known.clear();
            fromNsd.clear();
        }
        holdMulticast(false);
    }
}
