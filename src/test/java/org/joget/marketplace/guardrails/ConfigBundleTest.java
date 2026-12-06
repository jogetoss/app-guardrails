package org.joget.marketplace.guardrails;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import java.util.Locale;
import java.util.ResourceBundle;
import org.junit.Test;

/** The Configure form's labels load per language the way the property editor loads them, with English as the fallback. */
public class ConfigBundleTest {

    private static final String BUNDLE = "messages/appGuardrailsConfig";

    @Test
    public void everyLanguageLoadsAndDoesNotShowTheRuleIds() {
        ResourceBundle en = ResourceBundle.getBundle(BUNDLE, Locale.ENGLISH);
        for (String tag : new String[]{"ar", "hu", "ko", "ms", "th", "zh_CN", "zh_TW"}) {
            String[] p = tag.split("_");
            ResourceBundle b = ResourceBundle.getBundle(BUNDLE, p.length > 1 ? new Locale(p[0], p[1]) : new Locale(p[0]));
            assertNotEquals(tag, en.getString("appGuardrails.config.limits"), b.getString("appGuardrails.config.limits"));
            for (String key : en.keySet()) {
                if (key.startsWith("appGuardrails.config.rule.")) {
                    String id = key.substring("appGuardrails.config.rule.".length());
                    assertEquals(tag + " " + key, true, !b.getString(key).contains(id));
                }
            }
        }
    }

    @Test
    public void anotherLanguageFallsBackToEnglish() {
        assertEquals("Limits", ResourceBundle.getBundle(BUNDLE, Locale.FRENCH).getString("appGuardrails.config.limits"));
    }
}
