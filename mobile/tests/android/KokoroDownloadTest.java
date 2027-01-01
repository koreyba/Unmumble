package online.unmumble.app;

import static org.junit.Assert.*;
import org.junit.Test;

public class KokoroDownloadTest {
    @Test public void acceptsASeparatelyParcelledStopForTheActiveDownload() {
        String session = "active-download";
        String copy = new String(session.toCharArray());
        assertNotSame(session, copy);
        assertTrue(KokoroDownload.sameSession(733, session, 733, copy));
    }

    @Test public void rejectsLateOrUnidentifiedCallbacksAfterRescheduling() {
        assertFalse(KokoroDownload.sameSession(733, "old", 733, "current"));
        assertFalse(KokoroDownload.sameSession(734, "current", 733, "current"));
        assertFalse(KokoroDownload.sameSession(733, null, 733, null));
    }
}
