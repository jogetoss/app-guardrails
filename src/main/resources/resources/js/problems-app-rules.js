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

    // rule id, the count's name, the setting, what it is called, and what to do about it
    [
        ["app.tooManyForms", "forms", "maxForms", "forms",
            "Every form is loaded and listed in the builders and in the pickers. Look for forms that can be merged, unused forms to delete, or parts to move into a separate app."],
        ["app.tooManyLists", "datalists", "maxLists", "lists",
            "Look for lists that can be merged, using filters instead of copies, unused lists to delete, or parts to move into a separate app."],
        ["app.tooManyUserviews", "userviews", "maxUserviews", "UIs",
            "Each UI is a separate site with its own menus and permissions. Look for UIs that can be merged into one with more menus and categories."],
        ["app.tooManyBeanshell", "beanshell", "maxBeanshell", "BeanShell scripts and #beanshell.…# uses",
            "Each one runs on the server when its part of the app is used, and is hard to test. Merge scripts that do the same job, move shared logic into a plugin, or use a built-in plugin where one fits."]
    ].forEach(function (r) {
        Engine.register("app", r[0], function (data, options, add) {
            var n = data && data[r[1]], max = options[r[2]];
            if (typeof n === "number" && typeof max === "number" && max >= 0 && n > max) {
                add({severity: "warning", elementId: "", path: [],
                    message: "This app has " + n + " " + r[3] + " (more than " + max + ").", fix: r[4]});
            }
        });
    });

    return Engine;
}));
