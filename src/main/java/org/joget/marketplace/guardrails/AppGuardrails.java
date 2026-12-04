package org.joget.marketplace.guardrails;

import java.util.Enumeration;
import java.util.HashMap;
import java.util.Locale;
import java.util.MissingResourceException;
import java.util.ResourceBundle;
import java.util.Map;
import javax.servlet.http.HttpServletRequest;
import org.joget.apps.app.model.UiHtmlInjectorPluginAbstract;
import org.joget.apps.app.service.AppUtil;
import org.joget.plugin.base.PluginManager;

/**
 * Adds a Problems button to the form, list, UI, process, API, AI Agent, code and theme builders and the App Composer. The checks run in the browser (resources/js), on the definition being edited,
 * so this class only injects the script that loads them.
 */
public class AppGuardrails extends UiHtmlInjectorPluginAbstract {

    @Override
    public String getName() {
        return "App Guardrails";
    }

    @Override
    public String getVersion() {
        return "8.2-SNAPSHOT";
    }

    @Override
    public String getDescription() {
        return "Shows what to fix, and where, while you edit a builder";
    }

    public String getLabel() {
        return "App Guardrails";
    }

    public String getClassName() {
        return getClass().getName();
    }

    public String getPropertyOptions() {
        return "";
    }

    @Override
    public String[] getInjectUrlPatterns() {
        return new String[]{
            "/web/console/app/*/*/form/builder/*",
            "/web/console/app/*/*/datalist/builder/*",
            "/web/console/app/*/*/userview/builder/*",
            "/web/console/app/*/*/process/builder",
            // pages of builders this plugin does not check: the script runs there only to take the button away when
            // the console switches to them without a page load
            "/web/console/app/*/*/cbuilder/*/design/*",
            "/web/console/app/*/*/builders"
        };
    }

    @Override
    public boolean isIncludeForAjaxThemePageSwitching() {
        return false;
    }

    @Override
    public String getHtml(HttpServletRequest request) {
        PluginManager pluginManager = (PluginManager) AppUtil.getApplicationContext().getBean("pluginManager");
        Map data = new HashMap();
        data.put("plugin", this);
        data.put("messagesJson", messagesJson(currentLocale()));
        return pluginManager.getPluginFreeMarkerTemplate(data, getClassName(), "/templates/AppGuardrails.ftl", null);
    }

    /** The console language, through AppUtil: the plugin bundle does not import Spring, so LocaleContextHolder is not visible to it. */
    static Locale currentLocale() {
        String code = AppUtil.getAppLocale();
        if (code == null || code.isEmpty()) {
            return Locale.ENGLISH;
        }
        String[] parts = code.split("_", 3);
        return new Locale(parts[0], parts.length > 1 ? parts[1] : "", parts.length > 2 ? parts[2] : "");
    }

    static final String MESSAGES = "messages/appGuardrails";

    /**
     * The messages for a locale as a JSON object that is safe inside a script element. Only the locale's own bundle and the
     * English base are used (the JVM's default locale is not a fallback), so a missing translation shows English.
     */
    static String messagesJson(Locale locale) {
        StringBuilder json = new StringBuilder("{");
        try {
            ResourceBundle bundle = ResourceBundle.getBundle(MESSAGES, locale, AppGuardrails.class.getClassLoader(),
                    ResourceBundle.Control.getNoFallbackControl(ResourceBundle.Control.FORMAT_PROPERTIES));
            boolean first = true;
            for (Enumeration<String> keys = bundle.getKeys(); keys.hasMoreElements();) {
                String key = keys.nextElement();
                json.append(first ? "" : ",");
                first = false;
                json.append(quote(key)).append(':').append(quote(bundle.getString(key)));
            }
        } catch (MissingResourceException e) {
            // no bundle: the script uses its built-in English
        }
        return json.append('}').toString();
    }

    private static String quote(String s) {
        StringBuilder out = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': out.append("\\\""); break;
                case '\\': out.append("\\\\"); break;
                case '\n': out.append("\\n"); break;
                case '\r': out.append("\\r"); break;
                case '\t': out.append("\\t"); break;
                case '<': case '>': case '&': case '\u2028': case '\u2029':
                    out.append(String.format("\\u%04x", (int) c)); break;
                default:
                    if (c < 0x20) {
                        out.append(String.format("\\u%04x", (int) c));
                    } else {
                        out.append(c);
                    }
            }
        }
        return out.append('"').toString();
    }
}
