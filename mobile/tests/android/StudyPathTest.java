package online.unmumble.app;

import static org.junit.Assert.assertEquals;
import org.junit.Test;

public class StudyPathTest {
    @Test public void scopesPopupCallsWithoutChangingLegacyRequests() {
        assertEquals("/api/phrases?id=1", AccountApi.studyPath("/api/phrases?id=1", "en"));
        assertEquals("/api/phrases?id=1&study=de", AccountApi.studyPath("/api/phrases?id=1", "de"));
        for (String path : new String[]{"/api/translate", "/api/phrases/lookup", "/api/phrases"}) {
            assertEquals(path + "?study=de", AccountApi.studyPath(path, "de"));
        }
    }
}
