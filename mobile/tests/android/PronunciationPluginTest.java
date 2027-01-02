package online.unmumble.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import java.util.Locale;
import org.junit.Test;

public class PronunciationPluginTest {
    @Test public void keepsGermanRegionAndAcceptsWebVoiceTags() {
        assertEquals(Locale.GERMANY, PronunciationPlugin.speechLocale("de-DE"));
        assertEquals(Locale.forLanguageTag("de-AT"), PronunciationPlugin.speechLocale("de-AT"));
        assertEquals(Locale.forLanguageTag("de-CH"), PronunciationPlugin.speechLocale("de_CH"));
        assertEquals(Locale.GERMAN, PronunciationPlugin.speechLocale("de"));
    }

    @Test public void onlyOmittedOrEmptyLanguageUsesTheLegacyEnglishDefault() {
        assertEquals(Locale.US, PronunciationPlugin.speechLocale(null));
        assertEquals(Locale.US, PronunciationPlugin.speechLocale(""));
        assertEquals(Locale.UK, PronunciationPlugin.speechLocale("en-GB"));
        assertThrows(IllegalArgumentException.class, () -> PronunciationPlugin.speechLocale("??"));
    }
}
