package org.joget.marketplace.guardrails;

import static org.junit.Assert.assertEquals;
import java.util.HashMap;
import java.util.Map;
import org.junit.Test;

public class SettingsJsonTest {

    private static final String EMPTY = "{\"*\":{\"enabledRules\":[],\"disabledRules\":[]}}";

    private static Map<String, String> limits(String... nameValue) {
        Map<String, String> m = new HashMap<String, String>();
        for (int i = 0; i + 1 < nameValue.length; i += 2) {
            m.put(nameValue[i], nameValue[i + 1]);
        }
        return m;
    }

    @Test
    public void nothingSavedPassesEmptyLists() {
        assertEquals(EMPTY, AppGuardrails.settingsJson(null, "", limits("form.columnCountWarn", " ")));
        assertEquals(EMPTY, AppGuardrails.settingsFromProperties(null));
    }

    @Test
    public void rulesAndLimitsAreMapped() {
        assertEquals("{\"*\":{\"enabledRules\":[\"form.namingConvention\"],\"disabledRules\":[\"security.plainHttp\",\"common.requiredEmpty\"]},"
                + "\"beanshell\":{\"maxLines\":200},\"form\":{\"columnCountError\":120,\"columnCountWarn\":60}}",
                AppGuardrails.settingsJson("form.namingConvention", "security.plainHttp;common.requiredEmpty",
                        limits("form.columnCountWarn", "60", "form.columnCountError", "120", "beanshell.maxLines", "200")));
    }

    @Test
    public void everyLimitOfTheFormIsMapped() {
        Map<String, String> m = new HashMap<String, String>();
        String[][] all = {{"form", "columnCountWarn"}, {"form", "columnCountError"}, {"form", "inlineOptionsWarn"}, {"form", "warnIdentifierLength"},
            {"datalist", "maxVisibleColumns"}, {"process", "variableCountWarn"}, {"beanshell", "maxLines"}, {"beanshell", "loopCountLimit"},
            {"beanshell", "maxScripts"}, {"app", "maxForms"}, {"app", "maxLists"}, {"app", "maxUserviews"}, {"app", "maxBeanshell"},
            {"security", "maxIssuesPerRule"}};
        int n = 100;
        for (String[] l : all) {
            m.put("limit_" + l[0] + "_" + l[1], String.valueOf(n++));
        }
        m.put("limit_form_columnCountWarn", "5");
        m.put("limit_form_columnCountError", "9");
        String json = AppGuardrails.settingsFromProperties(m);
        for (String[] l : all) {
            assertEquals(l[0] + "." + l[1], true, java.util.regex.Pattern.compile("\"" + l[0] + "\":\\{[^}]*\"" + l[1] + "\":" + m.get("limit_" + l[0] + "_" + l[1]) + "[,}]").matcher(json).find());
        }
    }

    @Test
    public void groupedListsAreJoined() {
        Map<String, String> m = new HashMap<String, String>();
        m.put("disabledRules_form", "form.noOptions;form.duplicateId");
        m.put("disabledRules_security", "security.plainHttp");
        m.put("enabledRules", "form.namingConvention");
        m.put("limit_beanshell_loopCountLimit", "500");
        m.put("limit_not valid_x", "5");
        String json = AppGuardrails.settingsFromProperties(m);
        assertEquals(true, json.contains("\"form.noOptions\"") && json.contains("\"form.duplicateId\"") && json.contains("\"security.plainHttp\""));
        assertEquals(true, json.contains("\"enabledRules\":[\"form.namingConvention\"]"));
        assertEquals(true, json.contains("\"beanshell\":{\"loopCountLimit\":500}"));
        assertEquals(false, json.contains("valid"));
    }

    @Test
    public void badValuesAreDropped() {
        assertEquals(EMPTY, AppGuardrails.settingsJson("</script>;a;x.y.z", "\";alert(1)",
                limits("form.columnCountWarn", "0", "form.columnCountError", "-5", "beanshell.maxLines", "1e3", "beanshell.loopCountLimit", "abc",
                        "beanshell.maxScripts", "99999999999", "a.b\";alert(1)", "5", "</script>", "5")));
    }

    @Test
    public void spacesTrailingSeparatorAndBadIdsMixedWithGoodOnes() {
        assertEquals("{\"*\":{\"enabledRules\":[],\"disabledRules\":[\"a.b\",\"c.d\"]},\"beanshell\":{\"loopCountLimit\":999999999,\"maxLines\":7}}",
                AppGuardrails.settingsJson("", " a.b ;x;c.d;", limits("beanshell.maxLines", "007", "beanshell.loopCountLimit", "999999999",
                        "beanshell.maxScripts", "1000000000")));
    }

    @Test
    public void warningAtOrAboveErrorIsIgnored() {
        assertEquals("{\"*\":{\"enabledRules\":[],\"disabledRules\":[]},\"form\":{\"columnCountError\":150}}",
                AppGuardrails.settingsJson("", "", limits("form.columnCountWarn", "200", "form.columnCountError", "150")));
        // equal is not below
        assertEquals("{\"*\":{\"enabledRules\":[],\"disabledRules\":[]},\"form\":{\"columnCountError\":150}}",
                AppGuardrails.settingsJson("", "", limits("form.columnCountWarn", "150", "form.columnCountError", "150")));
        assertEquals("{\"*\":{\"enabledRules\":[],\"disabledRules\":[]},\"form\":{\"columnCountWarn\":200}}",
                AppGuardrails.settingsJson("", "", limits("form.columnCountWarn", "200")));
    }
}
