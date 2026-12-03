/*
 * App Guardrails: whole-app rules, for the App Composer page. The data they read is not a definition: the Problems
 * panel builds it from the app's own lists ({forms, datalists, userviews}: how many of each) and from the App
 * Composer's overview scan ({beanshell}: how many BeanShell scripts and #beanshell.…# uses the app has, or null when the
 * scan is not available). A count that is null or missing is not checked. Warnings only: a big app is allowed, it just
 * costs more to build, load and look after.
 *
 *   app.tooManyForms, app.tooManyLists, app.tooManyUserviews, app.tooManyBeanshell
 *
 * Settings: Engine.configure({app: {maxForms: 100, maxLists: 100, maxUserviews: 20, maxBeanshell: 50}}).
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./problems-engine.js"));
    } else {
        factory(root.BuilderProblems);
    }
}(typeof self !== "undefined" ? self : this, function (Engine) {
    "use strict";

    if (!Engine.defaults.app) {
        Engine.defaults.app = {maxForms: 100, maxLists: 100, maxUserviews: 20, maxBeanshell: 50};
    }

    // rule id, the count's name, the setting, what the things are called, and what to do about it
    [
        ["app.tooManyForms", "forms", "maxForms",
            function (n, max) {
                return Engine.t("app.tooManyForms", "This app has {0} {1} (more than {2}).", [n, Engine.t("app.tooManyForms.what", "forms"), max]);
            },
            function () {
                return Engine.t("app.tooManyForms.fix", "Every form is loaded and listed in the builders and in the pickers. Look for forms that can be merged, unused forms to delete, or parts to move into a separate app.");
            }],
        ["app.tooManyLists", "datalists", "maxLists",
            function (n, max) {
                return Engine.t("app.tooManyLists", "This app has {0} {1} (more than {2}).", [n, Engine.t("app.tooManyLists.what", "lists"), max]);
            },
            function () {
                return Engine.t("app.tooManyLists.fix", "Look for lists that can be merged, using filters instead of copies, unused lists to delete, or parts to move into a separate app.");
            }],
        ["app.tooManyUserviews", "userviews", "maxUserviews",
            function (n, max) {
                return Engine.t("app.tooManyUserviews", "This app has {0} {1} (more than {2}).", [n, Engine.t("app.tooManyUserviews.what", "UIs"), max]);
            },
            function () {
                return Engine.t("app.tooManyUserviews.fix", "Each UI is a separate site with its own menus and permissions. Look for UIs that can be merged into one with more menus and categories.");
            }],
        ["app.tooManyBeanshell", "beanshell", "maxBeanshell",
            function (n, max) {
                return Engine.t("app.tooManyBeanshell", "This app has {0} {1} (more than {2}).", [n, Engine.t("app.tooManyBeanshell.what", "BeanShell scripts and #beanshell.…# uses"), max]);
            },
            function () {
                return Engine.t("app.tooManyBeanshell.fix", "Each one runs on the server when its part of the app is used, and is hard to test. Merge scripts that do the same job, move shared logic into a plugin, or use a built-in plugin where one fits.");
            }]
    ].forEach(function (r) {
        Engine.register("app", r[0], function (data, options, add) {
            var n = data && data[r[1]], max = options[r[2]];
            if (typeof n === "number" && typeof max === "number" && max >= 0 && n > max) {
                add({severity: "warning", elementId: "", path: [],
                    message: r[3](n, max), fix: r[4]()});
            }
        });
    });

    return Engine;
}));
