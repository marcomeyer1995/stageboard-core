package de.stageboard.app;

import android.util.Log;

import java.io.ByteArrayOutputStream;
import java.net.DatagramPacket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * mDNS on this device's own band hotspot (#1133, docs/39): Android's NSD announces and listens only on the networks the device is a
 * client of, never on the interface of a hotspot it opened (measured on the Xiaomi phone, Android 16). So the device that opens the
 * band hotspot would be invisible there - its announcement (`_sbdevice._tcp`), its host (`_stageboard._tcp`) - and would hear nobody.
 * This small responder covers exactly that interface: it answers queries for the services the app registered here, announces them
 * when they change, asks for the other devices every 20 s and reports what it hears. Everywhere else Android's NSD stays in charge.
 *
 * The band hotspot is a Wi-Fi Direct group (#1183), and its owner passes no multicast on to the clients: every packet sent here also
 * goes unicast to each device heard lately, and what one client sends is passed on to the others - so they hear each other too.
 */
final class HotspotMdns {
    private static final String TAG = "StageBoardHotspotMdns";
    private static final InetAddress GROUP;
    private static final int PORT = 5353;
    private static final int TTL = 120;
    private static final int PTR = 12, TXT = 16, A = 1, SRV = 33, ANY = 255;
    static final String DEVICE_TYPE = "_sbdevice._tcp.local";
    private static final long QUERY_EVERY_MS = 20_000;
    /** Devices heard on the hotspot, with when: answers go to them unicast too, and what one says is passed on to the others (#1183). */
    private final java.util.concurrent.ConcurrentHashMap<InetAddress, Long> peers = new java.util.concurrent.ConcurrentHashMap<>();
    /** A device not heard for this long is reported lost (it answers every query while it is there). */
    private static final long LOST_AFTER_MS = 75_000;

    static {
        InetAddress group = null;
        try {
            group = InetAddress.getByName("224.0.0.251");
        } catch (Exception ignored) {
            // Cannot happen for a literal.
        }
        GROUP = group;
    }

    /** One service the app announces: its instance label, type (`_x._tcp.local`), port, TXT. */
    private static final class Service {
        final String label;
        final String type;
        final int port;
        final Map<String, String> txt;

        Service(String label, String type, int port, Map<String, String> txt) {
            this.label = label;
            this.type = type;
            this.port = port;
            this.txt = txt;
        }

        String instance() {
            return label + "." + type;
        }
    }

    /** What is heard: a device's instance on the hotspot. */
    interface Listener {
        void found(String label, String address, int port, Map<String, String> txt);
        void lost(String label);
    }

    private static final HotspotMdns INSTANCE = new HotspotMdns();

    static HotspotMdns get() {
        return INSTANCE;
    }

    private final Map<String, Service> services = new LinkedHashMap<>();
    private final List<Listener> listeners = new CopyOnWriteArrayList<>();
    private final Map<String, Long> heardAt = new HashMap<>();
    private final String hostname = "sb-" + UUID.randomUUID().toString().substring(0, 8) + ".local";
    private MulticastSocket socket;
    private NetworkInterface iface;
    private Inet4Address address;
    private int prefixLength;
    private ScheduledExecutorService timer;
    private final java.util.concurrent.ExecutorService io = Executors.newSingleThreadExecutor();
    private Thread receiver;

    /** The last thing that happened, for the network page's status (and for finding out why it does not answer). */
    volatile String note = "off";

    private HotspotMdns() {}

    void addListener(Listener listener) {
        listeners.add(listener);
    }

    void removeListener(Listener listener) {
        listeners.remove(listener);
    }

    /** Registers (or replaces) a service under `key`; announced at once when the hotspot is open. */
    synchronized void setService(String key, String label, String type, int port, Map<String, String> txt) {
        services.put(key, new Service(label, type.endsWith(".local") ? type : type + ".local", port, new LinkedHashMap<>(txt)));
        if (socket != null) send(response(Collections.singletonList(services.get(key)), TTL));
    }

    synchronized void removeService(String key) {
        Service gone = services.remove(key);
        if (gone != null && socket != null) send(response(Collections.singletonList(gone), 0));
    }

    synchronized boolean running() {
        return socket != null;
    }

    /** Starts on the hotspot's interface; a second start on the same interface does nothing. */
    synchronized void start(NetworkInterface on, Inet4Address at, int prefix) {
        if (socket != null && on.equals(iface)) return;
        stop();
        try {
            MulticastSocket s = new MulticastSocket(null);
            s.setReuseAddress(true);
            s.bind(new InetSocketAddress(PORT));
            s.setNetworkInterface(on);
            s.joinGroup(new InetSocketAddress(GROUP, PORT), on);
            s.setTimeToLive(255);
            socket = s;
            iface = on;
            address = at;
            prefixLength = prefix;
        } catch (Exception e) {
            Log.w(TAG, "not started on " + on.getName() + ": " + e.getMessage());
            note = "failed on " + on.getName() + ": " + e;
            return;
        }
        Log.i(TAG, "answering on " + on.getName() + " " + at.getHostAddress());
        note = "on " + on.getName() + " " + at.getHostAddress();
        final MulticastSocket s = socket;
        receiver = new Thread(() -> receive(s), "hotspot-mdns");
        receiver.setDaemon(true);
        receiver.start();
        timer = Executors.newSingleThreadScheduledExecutor();
        // Announce twice (RFC 6762 §8.3), then ask for the others now and every 20 s.
        timer.schedule(this::announceAll, 0, TimeUnit.MILLISECONDS);
        timer.schedule(this::announceAll, 1, TimeUnit.SECONDS);
        timer.scheduleWithFixedDelay(this::queryAndExpire, 500, QUERY_EVERY_MS, TimeUnit.MILLISECONDS);
    }

    synchronized void stop() {
        if (socket == null) return;
        if (!services.isEmpty()) send(response(new ArrayList<>(services.values()), 0));
        if (timer != null) timer.shutdownNow();
        timer = null;
        // Closed after the goodbye went out.
        final MulticastSocket closing = socket;
        io.execute(closing::close);
        socket = null;
        iface = null;
        note = "off";
        receiver = null;
        List<String> gone = new ArrayList<>(heardAt.keySet());
        heardAt.clear();
        peers.clear();
        for (String label : gone) for (Listener l : listeners) l.lost(label);
    }

    private synchronized void announceAll() {
        if (socket != null && !services.isEmpty()) send(response(new ArrayList<>(services.values()), TTL));
    }

    private void queryAndExpire() {
        synchronized (this) {
            if (socket == null) return;
            send(query(DEVICE_TYPE));
        }
        long now = System.currentTimeMillis();
        List<String> gone = new ArrayList<>();
        synchronized (heardAt) {
            heardAt.entrySet().removeIf((e) -> {
                if (now - e.getValue() < LOST_AFTER_MS) return false;
                gone.add(e.getKey());
                return true;
            });
        }
        for (String label : gone) for (Listener l : listeners) l.lost(label);
    }

    /** Sends off the caller's thread - callers include Android's main thread, which may not touch the network. */
    private void send(byte[] packet) {
        MulticastSocket s = socket;
        if (s == null || packet == null) return;
        io.execute(() -> {
            try {
                s.send(new DatagramPacket(packet, packet.length, GROUP, PORT));
                // Multicast from the group owner does not reach its clients (measured on the Xiaomi phone, #1183): the same packet also
                // goes straight to every device heard here lately.
                for (InetAddress peer : freshPeers(null)) s.send(new DatagramPacket(packet, packet.length, peer, PORT));
            } catch (Exception e) {
                Log.w(TAG, "send: " + e.getMessage());
            }
        });
    }

    /** Devices heard in the last 75 s, without `except`. */
    private List<InetAddress> freshPeers(InetAddress except) {
        long now = System.currentTimeMillis();
        List<InetAddress> fresh = new ArrayList<>();
        for (Map.Entry<InetAddress, Long> peer : peers.entrySet()) {
            if (now - peer.getValue() > 75_000) peers.remove(peer.getKey());
            else if (!peer.getKey().equals(except)) fresh.add(peer.getKey());
        }
        return fresh;
    }

    private void relay(byte[] packet, InetAddress from) {
        MulticastSocket s = socket;
        if (s == null) return;
        List<InetAddress> to = freshPeers(from);
        if (to.isEmpty()) return;
        io.execute(() -> {
            for (InetAddress peer : to) {
                try {
                    s.send(new DatagramPacket(packet, packet.length, peer, PORT));
                } catch (Exception e) {
                    Log.w(TAG, "relay: " + e.getMessage());
                }
            }
        });
    }

    private void receive(MulticastSocket s) {
        byte[] buffer = new byte[9000];
        while (!s.isClosed()) {
            DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
            try {
                s.receive(packet);
            } catch (Exception e) {
                return;
            }
            // The socket hears every interface's port 5353; only the hotspot's own network is ours.
            if (!onHotspot(packet.getAddress()) || packet.getAddress().equals(address)) continue;
            InetAddress from = packet.getAddress();
            peers.put(from, System.currentTimeMillis());
            // Clients do not hear each other either - the owner passes on what one says (asks or answers) to the others.
            relay(java.util.Arrays.copyOf(packet.getData(), packet.getLength()), from);
            try {
                handle(packet.getData(), packet.getLength(), packet.getAddress(), packet.getPort());
            } catch (Exception e) {
                // A packet we cannot read is someone else's business.
            }
        }
    }

    private boolean onHotspot(InetAddress from) {
        Inet4Address own = address;
        if (!(from instanceof Inet4Address) || own == null) return false;
        int mask = prefixLength == 0 ? 0 : -1 << (32 - prefixLength);
        return (toInt(from.getAddress()) & mask) == (toInt(own.getAddress()) & mask);
    }

    private static int toInt(byte[] b) {
        return ((b[0] & 0xff) << 24) | ((b[1] & 0xff) << 16) | ((b[2] & 0xff) << 8) | (b[3] & 0xff);
    }

    // --- Reading ---

    private void handle(byte[] data, int length, InetAddress from, int fromPort) {
        Reader r = new Reader(data, length);
        int id = r.u16();
        int flags = r.u16();
        int qd = r.u16(), an = r.u16(), ns = r.u16(), ar = r.u16();
        boolean isResponse = (flags & 0x8000) != 0;
        if (!isResponse) {
            List<Service> answer = new ArrayList<>();
            boolean wantsA = false;
            for (int i = 0; i < qd; i++) {
                String name = r.name().toLowerCase(Locale.ROOT);
                int type = r.u16();
                r.u16();
                synchronized (this) {
                    for (Service s : services.values()) {
                        boolean typeMatch = name.equals(s.type.toLowerCase(Locale.ROOT)) && (type == PTR || type == ANY);
                        boolean instanceMatch = name.equals(s.instance().toLowerCase(Locale.ROOT));
                        if ((typeMatch || instanceMatch) && !answer.contains(s)) answer.add(s);
                    }
                }
                if (name.equals(hostname.toLowerCase(Locale.ROOT)) && (type == A || type == ANY)) wantsA = true;
            }
            if (answer.isEmpty() && !wantsA) return;
            byte[] reply = answer.isEmpty() ? addressOnly() : response(answer, TTL);
            if (reply == null) return;
            if (fromPort == PORT) {
                send(reply);
            } else {
                // A "legacy unicast" asker (RFC 6762 §6.7): straight back, with its id.
                reply[0] = (byte) (id >> 8);
                reply[1] = (byte) id;
                try {
                    MulticastSocket s = socket;
                    if (s != null) s.send(new DatagramPacket(reply, reply.length, from, fromPort));
                } catch (Exception ignored) {
                    // It asks again.
                }
            }
            return;
        }
        for (int i = 0; i < qd; i++) {
            r.name();
            r.u16();
            r.u16();
        }
        Map<String, String> ptr = new HashMap<>();
        Map<String, Integer> ptrTtl = new HashMap<>();
        Map<String, Object[]> srv = new HashMap<>();
        Map<String, Map<String, String>> txt = new HashMap<>();
        Map<String, String> a = new HashMap<>();
        int records = an + ns + ar;
        for (int i = 0; i < records; i++) {
            String name = r.name();
            int type = r.u16();
            r.u16();
            long ttl = r.u32();
            int len = r.u16();
            int end = r.pos + len;
            if (type == PTR) {
                String target = r.name();
                if (name.equalsIgnoreCase(DEVICE_TYPE)) {
                    ptr.put(target.toLowerCase(Locale.ROOT), target);
                    ptrTtl.put(target.toLowerCase(Locale.ROOT), (int) ttl);
                }
            } else if (type == SRV) {
                r.u16();
                r.u16();
                int port = r.u16();
                srv.put(name.toLowerCase(Locale.ROOT), new Object[] { port, r.name().toLowerCase(Locale.ROOT) });
            } else if (type == TXT) {
                Map<String, String> kv = new LinkedHashMap<>();
                while (r.pos < end) {
                    int n = r.u8();
                    String entry = new String(data, r.pos, n, StandardCharsets.UTF_8);
                    r.pos += n;
                    int eq = entry.indexOf('=');
                    if (eq > 0) kv.put(entry.substring(0, eq), entry.substring(eq + 1));
                    else if (!entry.isEmpty()) kv.put(entry, "");
                }
                txt.put(name.toLowerCase(Locale.ROOT), kv);
            } else if (type == A && len == 4) {
                a.put(name.toLowerCase(Locale.ROOT), (data[r.pos] & 0xff) + "." + (data[r.pos + 1] & 0xff) + "." + (data[r.pos + 2] & 0xff) + "." + (data[r.pos + 3] & 0xff));
            }
            r.pos = end;
        }
        // An answer names the instance by PTR, or only by its SRV/TXT (a re-announcement).
        for (String key : txt.keySet()) if (key.endsWith("." + DEVICE_TYPE) && !ptr.containsKey(key)) ptr.put(key, key);
        for (Map.Entry<String, String> e : ptr.entrySet()) {
            String key = e.getKey();
            String full = e.getValue();
            String label = full.substring(0, Math.max(0, full.length() - DEVICE_TYPE.length() - 1));
            Integer t = ptrTtl.get(key);
            if (t != null && t == 0) {
                synchronized (heardAt) {
                    heardAt.remove(label);
                }
                for (Listener l : listeners) l.lost(label);
                continue;
            }
            Map<String, String> kv = txt.get(key);
            if (kv == null) continue;
            Object[] s = srv.get(key);
            int port = s == null ? 9 : (Integer) s[0];
            String target = s == null ? null : (String) s[1];
            String addr = target != null && a.containsKey(target) ? a.get(target) : from.getHostAddress();
            synchronized (heardAt) {
                heardAt.put(label, System.currentTimeMillis());
            }
            for (Listener l : listeners) l.found(label, addr, port, kv);
        }
    }

    private static final class Reader {
        final byte[] d;
        final int length;
        int pos = 0;

        Reader(byte[] d, int length) {
            this.d = d;
            this.length = length;
        }

        int u8() {
            if (pos >= length) throw new IllegalStateException("short");
            return d[pos++] & 0xff;
        }

        int u16() {
            return (u8() << 8) | u8();
        }

        long u32() {
            return ((long) u16() << 16) | u16();
        }

        String name() {
            StringBuilder out = new StringBuilder();
            int p = pos;
            boolean jumped = false;
            int hops = 0;
            while (true) {
                if (p >= length) throw new IllegalStateException("short");
                int n = d[p] & 0xff;
                if (n == 0) {
                    p++;
                    break;
                }
                if ((n & 0xc0) == 0xc0) {
                    int target = ((n & 0x3f) << 8) | (d[p + 1] & 0xff);
                    if (!jumped) pos = p + 2;
                    jumped = true;
                    p = target;
                    if (++hops > 20) throw new IllegalStateException("loop");
                    continue;
                }
                p++;
                if (out.length() > 0) out.append('.');
                out.append(new String(d, p, n, StandardCharsets.UTF_8));
                p += n;
            }
            if (!jumped) pos = p;
            return out.toString();
        }
    }

    // --- Writing ---

    /** Writes a name; the first label of an instance (`<label>._x._tcp.local`) may itself contain dots. */
    private static void writeLabels(ByteArrayOutputStream out, String name) {
        List<String> labels = new ArrayList<>();
        int service = name.indexOf("._");
        if (service > 0) {
            labels.add(name.substring(0, service));
            for (String l : name.substring(service + 1).split("\\.")) labels.add(l);
        } else {
            for (String l : name.split("\\.")) labels.add(l);
        }
        for (String l : labels) {
            byte[] b = l.getBytes(StandardCharsets.UTF_8);
            int n = Math.min(63, b.length);
            out.write(n);
            out.write(b, 0, n);
        }
        out.write(0);
    }

    private static void u16(ByteArrayOutputStream out, int v) {
        out.write((v >> 8) & 0xff);
        out.write(v & 0xff);
    }

    private static void u32(ByteArrayOutputStream out, long v) {
        u16(out, (int) (v >> 16));
        u16(out, (int) v);
    }

    private static void record(ByteArrayOutputStream out, String name, int type, boolean unique, int ttl, byte[] rdata) {
        writeLabels(out, name);
        u16(out, type);
        u16(out, unique ? 0x8001 : 0x0001);
        u32(out, ttl);
        u16(out, rdata.length);
        out.write(rdata, 0, rdata.length);
    }

    private static byte[] nameBytes(String name) {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        writeLabels(b, name);
        return b.toByteArray();
    }

    private byte[] response(List<Service> list, int ttl) {
        Inet4Address own = address;
        if (own == null || list.isEmpty()) return null;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        u16(out, 0);
        u16(out, 0x8400);
        u16(out, 0);
        u16(out, list.size() * 3 + 1);
        u16(out, 0);
        u16(out, 0);
        for (Service s : list) {
            record(out, s.type, PTR, false, ttl, nameBytes(s.instance()));
            ByteArrayOutputStream srv = new ByteArrayOutputStream();
            u16(srv, 0);
            u16(srv, 0);
            u16(srv, s.port);
            writeLabels(srv, hostname);
            record(out, s.instance(), SRV, true, ttl, srv.toByteArray());
            ByteArrayOutputStream txt = new ByteArrayOutputStream();
            for (Map.Entry<String, String> e : s.txt.entrySet()) {
                byte[] b = (e.getKey() + "=" + e.getValue()).getBytes(StandardCharsets.UTF_8);
                if (b.length > 255) continue;
                txt.write(b.length);
                txt.write(b, 0, b.length);
            }
            if (txt.size() == 0) txt.write(0);
            record(out, s.instance(), TXT, true, ttl, txt.toByteArray());
        }
        record(out, hostname, A, true, ttl == 0 ? 0 : TTL, own.getAddress());
        return out.toByteArray();
    }

    private byte[] addressOnly() {
        Inet4Address own = address;
        if (own == null) return null;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        u16(out, 0);
        u16(out, 0x8400);
        u16(out, 0);
        u16(out, 1);
        u16(out, 0);
        u16(out, 0);
        record(out, hostname, A, true, TTL, own.getAddress());
        return out.toByteArray();
    }

    private static byte[] query(String type) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        u16(out, 0);
        u16(out, 0);
        u16(out, 1);
        u16(out, 0);
        u16(out, 0);
        u16(out, 0);
        writeLabels(out, type);
        u16(out, PTR);
        u16(out, 0x0001);
        return out.toByteArray();
    }
}
