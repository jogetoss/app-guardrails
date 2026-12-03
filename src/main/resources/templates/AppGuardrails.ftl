<script>
    $(document).ready(function () {
        if (typeof CustomBuilder === "undefined") {
            return;
        }
        var base = CustomBuilder.contextPath + "/plugin/org.joget.marketplace.guardrails.AppGuardrails/";
        // the builder core is showing; its own type is the safest source, the URL the fallback
        var type = CustomBuilder.builderType;
        if (!type) {
            var m = /\/(form|datalist|userview|process)\/builder/.exec(window.location.pathname);
            type = m ? m[1] : "";
        }
        if (["form", "datalist", "userview", "process", "app"].indexOf(type) < 0) {
            // a builder this plugin does not check: take our button and panel away if a covered builder left them
            if (typeof BuilderProblemsUI !== "undefined") {
                BuilderProblemsUI.remove();
            }
            $("#bp-tools, #bp-panel").remove();
            return;
        }
        window.BuilderProblemsMessages = ${messagesJson};
        loadCSS(base + "css/problems.css");
        var chain = ["problems-engine", "problems-common-rules", "problems-security-rules", "problems-beanshell-rules"];
        if (type === "form") {
            chain.push("problems-form-rules", "problems-form-extra-rules");
        } else {
            chain.push("problems-" + type + "-rules");
        }
        chain.push("problems-ui");
        var next = function () {
            if (chain.length === 0) {
                BuilderProblems.setMessages(window.BuilderProblemsMessages);
                BuilderProblemsUI.init(type);
                return;
            }
            loadScript(base + "js/" + chain.shift() + ".js", next);
        };
        next();
    });
</script>
