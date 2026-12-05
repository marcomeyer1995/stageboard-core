package de.stageboard.app;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

/**
 * The requests the native host has handed to the app and waits on (`LocalHostPlugin.ask`). Plain Java, so it is tested
 * without a device.
 *
 * A request must never be held for nobody: the app's WebView keeps at most 6 connections to its own host, so 6 requests
 * waiting on an answer that cannot come block every further request of the app to itself until their wait runs out. That
 * happened when the host restarted for a newly founded band - the founder's PIN and the band code failed for 75 s (#1062).
 * So a request that arrives while nobody listens is answered at once, and stopping the host answers every open one.
 */
final class PendingRequests {

    /** What the app (or this class) answers to one request. */
    static final class Pending {
        final CountDownLatch done = new CountDownLatch(1);
        int status = 504;
        String contentType = "application/json";
        byte[] body = "{\"error\":\"timeout\"}".getBytes(StandardCharsets.UTF_8);

        void answer(int status, String contentType, byte[] body) {
            this.status = status;
            this.contentType = contentType;
            this.body = body;
            done.countDown();
        }

        boolean answered() {
            return done.getCount() == 0;
        }
    }

    /** The answer while the host is restarting or nobody listens: the app tries again. */
    static final int RESTARTING_STATUS = 503;
    static final byte[] RESTARTING_BODY = "{\"error\":\"host_restarting\"}".getBytes(StandardCharsets.UTF_8);

    private final Map<Long, Pending> open = new ConcurrentHashMap<>();
    private final AtomicLong nextId = new AtomicLong();

    /** A new request: its id and the answer to wait on. */
    long add(Pending p) {
        long id = nextId.incrementAndGet();
        open.put(id, p);
        return id;
    }

    /** The app's answer to request `id`; false when it is no longer open (answered, given up or released). */
    boolean answer(long id, int status, String contentType, byte[] body) {
        Pending p = open.get(id);
        if (p == null) return false;
        p.answer(status, contentType, body);
        return true;
    }

    /** Waits for the answer to `id` at most `timeoutMs`, then forgets the request. */
    Pending await(long id, Pending p, long timeoutMs) throws InterruptedException {
        try {
            p.done.await(timeoutMs, TimeUnit.MILLISECONDS);
        } finally {
            open.remove(id);
        }
        return p;
    }

    /** Answers every open request at once (the host stops): nothing waits for an answer that will not come. */
    void releaseAll() {
        for (Pending p : open.values()) {
            if (!p.answered()) p.answer(RESTARTING_STATUS, "application/json", RESTARTING_BODY);
        }
    }

    /** An answer given at once, for a request nobody would answer. */
    static Pending restarting() {
        Pending p = new Pending();
        p.answer(RESTARTING_STATUS, "application/json", RESTARTING_BODY);
        return p;
    }

    int openCount() {
        return open.size();
    }
}
