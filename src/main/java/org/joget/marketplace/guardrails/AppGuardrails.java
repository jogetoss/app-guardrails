package org.joget.marketplace.guardrails;

import java.util.HashMap;
import java.util.Map;
import javax.servlet.http.HttpServletRequest;
import org.joget.apps.app.model.UiHtmlInjectorPluginAbstract;
import org.joget.apps.app.service.AppUtil;
import org.joget.plugin.base.PluginManager;

/**
 * Adds a Problems button to the form, list, UI and process builders. The checks run in the browser (resources/js), on the definition being edited,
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
        return pluginManager.getPluginFreeMarkerTemplate(data, getClassName(), "/templates/AppGuardrails.ftl", null);
    }
}
