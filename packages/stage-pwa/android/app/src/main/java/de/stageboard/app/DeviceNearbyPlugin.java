package de.stageboard.app;

import android.content.Context;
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
    private final ArrayDeque<NsdServiceInfo> toResolve = new ArrayDeque<>();
    private boolean resolving = false;
    /** What was heard and not lost since - sent again when a reloaded page asks to watch while discovery already runs. */
    private final Map<String, JSObject> known = new java.util.HashMap<>();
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

    /** Starts listening; every resolved announcement arrives as a "device" event, a vanished one as "lost". */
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
            watching = new NsdManager.DiscoveryListener() {
                @Override public void onDiscoveryStarted(String serviceType) {}
                @Override public void onDiscoveryStopped(String serviceType) {}
                @Override public void onStartDiscoveryFailed(String serviceType, int errorCode) {
                    synchronized (DeviceNearbyPlugin.this) {
                        if (watching == this) watching = null;
                    }
                }
                @Override public void onStopDiscoveryFailed(String serviceType, int errorCode) {}
                @Override public void onServiceFound(NsdServiceInfo info) {
                    synchronized (toResolve) {
                        toResolve.add(info);
                    }
                    resolveNext();
                }
                @Override public void onServiceLost(NsdServiceInfo info) {
                    JSObject lost = new JSObject();
                    lost.put("service", info.getServiceName());
                    synchronized (known) {
                        known.remove(info.getServiceName());
                    }
                    notifyListeners("lost", lost);
                }
            };
        }
        holdMulticast(true);
        try {
            nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, watching);
            call.resolve();
        } catch (RuntimeException e) {
            synchronized (this) {
                watching = null;
            }
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void unwatch(PluginCall call) {
        NsdManager nsd = nsd();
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
        synchronized (known) {
            known.clear();
        }
        holdMulticast(false);
        call.resolve();
    }

    /** NsdManager resolves one service at a time before Android 14 - resolve them in turn. */
    private void resolveNext() {
        NsdServiceInfo next;
        synchronized (toResolve) {
            if (resolving || toResolve.isEmpty()) return;
            next = toResolve.poll();
            resolving = true;
        }
        NsdManager nsd = nsd();
        if (nsd == null) return;
        nsd.resolveService(next, new NsdManager.ResolveListener() {
            @Override
            public void onResolveFailed(NsdServiceInfo info, int errorCode) {
                done();
            }

            @Override
            public void onServiceResolved(NsdServiceInfo info) {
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
        synchronized (this) {
            if (watching != null && nsd != null) {
                try {
                    nsd.stopServiceDiscovery(watching);
                } catch (IllegalArgumentException ignored) {
                    // Not running.
                }
            }
            watching = null;
        }
        synchronized (known) {
            known.clear();
        }
        holdMulticast(false);
    }
}
