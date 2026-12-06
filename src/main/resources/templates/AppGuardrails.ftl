<script>
    $(document).ready(function () {
        if (typeof CustomBuilder === "undefined") {
            return;
        }
        var base = CustomBuilder.contextPath + "/plugin/org.joget.marketplace.guardrails.AppGuardrails/";
        // the builder core is showing; its own type is the safest source, the URL the fallback
        var type = CustomBuilder.builderType;
        if (!type) {
            var m = /\/(form|datalist|userview|process)\/builder/.exec(window.location.pathname) ||
                    /\/cbuilder\/(api|agent|code|theme|report)\/design\//.exec(window.location.pathname);
            type = m ? m[1] : "";
        }
        // builders with their own rule file, and builders that get the rules that apply to every builder
        var specific = ["datalist", "userview", "process", "app"];
        // the Report Builder has a Problems button and panel of its own: it only borrows the rules (no button of ours)
        var rulesOnly = type === "report";
        if (!rulesOnly && ["form", "datalist", "userview", "process", "app", "api", "agent", "code", "theme"].indexOf(type) < 0) {
            // a builder this plugin does not check: take our button and panel away if a covered builder left them
            if (typeof BuilderProblemsUI !== "undefined") {
                BuilderProblemsUI.remove();
            }
            $("#bp-tools, #bp-panel").remove();
            return;
        }
        if (rulesOnly && typeof BuilderProblemsUI !== "undefined") {
            BuilderProblemsUI.remove();
        }
        window.BuilderProblemsMessages = ${messagesJson};
        // what the administrator saved under Manage Plugins > App Guardrails > Configure
        window.BuilderProblemsSettings = ${settingsJson};
        if (!rulesOnly) {
            loadCSS(base + "css/problems.css");
        }
        var chain = ["problems-engine", "problems-common-rules", "problems-security-rules", "problems-beanshell-rules"];
        if (type === "form") {
            chain.push("problems-form-rules", "problems-form-extra-rules");
        } else if (specific.indexOf(type) >= 0) {
            chain.push("problems-" + type + "-rules");
        }
        if (!rulesOnly) {
            chain.push("problems-ui");
        }
        var next = function () {
            if (chain.length === 0) {
                BuilderProblems.setMessages(window.BuilderProblemsMessages);
                BuilderProblems.applySettings(window.BuilderProblemsSettings);
                if (rulesOnly) {
                    // the Report Builder asks for the rules on every change: ask once now that they are here
                    if (CustomBuilder.builderType === "report" && typeof ReportBuilder !== "undefined" && typeof ReportBuilder.refreshProblems === "function") {
                        ReportBuilder.refreshProblems();
                    }
                    return;
                }
                BuilderProblemsUI.init(type);
                return;
            }
            loadScript(base + "js/" + chain.shift() + ".js", next);
        };
        next();
    });
</script>
