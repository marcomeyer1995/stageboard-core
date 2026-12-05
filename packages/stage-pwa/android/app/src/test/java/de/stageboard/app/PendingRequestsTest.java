package de.stageboard.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;

/** #1062: a request the app cannot answer any more must not hold one of the app's 6 connections to its own host for 75 s. */
public class PendingRequestsTest {

    private static byte[] json(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }

    @Test
    public void theAppsAnswerReachesTheWaitingRequest() throws Exception {
        PendingRequests requests = new PendingRequests();
        PendingRequests.Pending p = new PendingRequests.Pending();
        long id = requests.add(p);
        assertTrue(requests.answer(id, 201, "application/json", json("{\"ok\":true}")));
        PendingRequests.Pending got = requests.await(id, p, 1_000);
        assertEquals(201, got.status);
        assertEquals(0, requests.openCount());
    }

    @Test
    public void stoppingTheHostAnswersEveryWaitingRequestAtOnce() throws Exception {
        PendingRequests requests = new PendingRequests();
        // Six requests in flight while the host restarts - all of the WebView's connections to its own host.
        long[] ids = new long[6];
        PendingRequests.Pending[] waiting = new PendingRequests.Pending[6];
        for (int i = 0; i < 6; i++) {
            waiting[i] = new PendingRequests.Pending();
            ids[i] = requests.add(waiting[i]);
        }
        AtomicReference<Long> waitedMs = new AtomicReference<>();
        Thread connection = new Thread(() -> {
            long start = System.nanoTime();
            try {
                requests.await(ids[0], waiting[0], 75_000);
            } catch (InterruptedException ignored) {
            }
            waitedMs.set((System.nanoTime() - start) / 1_000_000);
        });
        connection.start();
        Thread.sleep(50);

        requests.releaseAll();
        connection.join(2_000);

        assertFalse("the connection is free again", connection.isAlive());
        assertTrue("answered at once, not after 75 s: " + waitedMs.get() + " ms", waitedMs.get() < 2_000);
        for (PendingRequests.Pending p : waiting) {
            assertEquals(PendingRequests.RESTARTING_STATUS, p.status);
            assertTrue(p.answered());
        }
    }

    @Test
    public void aLateAnswerAfterTheReleaseChangesNothing() throws Exception {
        PendingRequests requests = new PendingRequests();
        PendingRequests.Pending p = new PendingRequests.Pending();
        long id = requests.add(p);
        requests.releaseAll();
        requests.await(id, p, 1_000);
        assertFalse(requests.answer(id, 200, "application/json", json("{}")));
        assertEquals(PendingRequests.RESTARTING_STATUS, p.status);
    }

    @Test
    public void aRequestNobodyListensToIsAnsweredAtOnce() {
        PendingRequests.Pending p = PendingRequests.restarting();
        assertTrue(p.answered());
        assertEquals(503, p.status);
    }

    @Test
    public void aRequestTheAppNeverAnswersStillEndsAfterItsWait() throws Exception {
        PendingRequests requests = new PendingRequests();
        PendingRequests.Pending p = new PendingRequests.Pending();
        long id = requests.add(p);
        PendingRequests.Pending got = requests.await(id, p, 50);
        assertEquals(504, got.status);
        assertEquals(0, requests.openCount());
    }
}
