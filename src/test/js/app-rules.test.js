"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const dir = "../../main/resources/resources/js/";
const Engine = require(dir + "problems-engine.js");
require(dir + "problems-security-rules.js");
require(dir + "problems-beanshell-rules.js");
require(dir + "problems-app-rules.js");

const run = (data) => Engine.check("app", data);
const ids = (issues) => issues.map((i) => i.ruleId).sort();

test("app: at or below the limits nothing is reported", () => {
    assert.deepStrictEqual(run({forms: 100, datalists: 100, userviews: 20, beanshell: 50}), []);
});

test("app: each count over its limit is one warning with the count and the limit", () => {
    const issues = run({forms: 101, datalists: 101, userviews: 21, beanshell: 51});
    assert.deepStrictEqual(ids(issues), ["app.tooManyBeanshell", "app.tooManyForms", "app.tooManyLists", "app.tooManyUserviews"]);
    assert.ok(issues.every((i) => i.severity === "warning" && i.elementId === "" && i.fix));
    assert.match(issues.find((i) => i.ruleId === "app.tooManyForms").message, /This app has 101 forms \(more than 100\)\./);
    assert.match(issues.find((i) => i.ruleId === "app.tooManyUserviews").message, /21 UIs \(more than 20\)/);
});

test("app: a count that is not known is not checked", () => {
    assert.deepStrictEqual(run({forms: null, datalists: undefined, userviews: null, beanshell: null}), []);
    assert.deepStrictEqual(run({forms: 500}).map((i) => i.ruleId), ["app.tooManyForms"]);
});

test("app: the limits can be changed, and a rule switched off", () => {
    Engine.configure({app: {maxForms: 5}});
    try {
        assert.strictEqual(run({forms: 6}).length, 1);
        assert.strictEqual(Engine.check("app", {forms: 6}, {disabledRules: ["app.tooManyForms"]}).length, 0);
        Engine.configure({app: {maxUserviews: 0}});
        assert.strictEqual(run({userviews: 1}).length, 1, "a limit of 0 flags any");
        assert.strictEqual(run({userviews: 0}).length, 0);
    } finally {
        Engine.options.app = {};
    }
});

test("app: the form rules do not run on it", () => {
    assert.ok(Engine.ruleIds("app").every((r) => /^app\./.test(r)));
});

// the Problems panel builds the data from the app's lists and the overview scan
function ui(lookup, overview) {
    const ajaxAnswer = {};
    const ctx = {ajaxAnswer, $: Object.assign(() => ({}), {ajax: () => { const h = {done(f) { if (!ajaxAnswer.fail) f(ajaxAnswer.body); return h; }, fail(f) { if (ajaxAnswer.fail) f(); return h; }, always(f) { f(); return h; }}; return h; }}), CustomBuilder: {builderType: "app", data: {}, appId: "a", appVersion: "1", contextPath: ""}, BuilderProblems: {check: (b, d) => ({b, d})}, document: {}, window: {}, setTimeout() {}, clearTimeout() {}};
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, dir, "problems-ui.js"), "utf8") + "\nthis.UI = BuilderProblemsUI;", ctx);
    ctx.UI.ajaxAnswer = ctx.ajaxAnswer;
    ctx.UI.builder = "app";
    ctx.UI.lookup = lookup;
    ctx.UI.overview = overview;
    return ctx.UI;
}

test("ui: the app data counts the lists and uses the overview's BeanShell count", () => {
    const u = ui({forms: {a: true, b: true}, datalists: {c: true}, userviews: {}}, {beanshell: 7});
    assert.strictEqual(JSON.stringify(u.appData()), JSON.stringify({forms: 2, datalists: 1, userviews: 0, beanshell: 7}));
    assert.strictEqual(u.loaded(), true);
});

test("ui: nothing is checked until the lists arrive, and the BeanShell count stays unknown without the scan", () => {
    const u = ui(null, null);
    assert.strictEqual(u.loaded(), false);
    assert.strictEqual(JSON.stringify(u.appData()), JSON.stringify({forms: null, datalists: null, userviews: null, beanshell: null}));
    assert.strictEqual(u.compute().length, 0);
    const v = ui({forms: {}, datalists: {}, userviews: {}}, null);
    assert.strictEqual(v.appData().beanshell, null);
    assert.strictEqual(JSON.stringify(v.compute().d), JSON.stringify({forms: 0, datalists: 0, userviews: 0, beanshell: null}));
});

test("ui: the App Composer is a covered builder", () => {
    assert.ok(ui(null, null).TYPES.indexOf("app") >= 0);
});

test("ui: the overview scan counts BeanShell entries across items; an empty answer or a failure leaves it unknown", () => {
    const load = (answer) => {
        const u = ui(null, null);
        Object.assign(u.ajaxAnswer, answer);
        u.schedule = () => {};
        u.setTimeout = () => {};
        u.loadOverview(false);
        return u.overview && u.overview.beanshell;
    };
    const item = (...tools) => ({data: tools.map((t) => ({tool: t, path: "p", label: "", content: ""}))});
    const BSH = "org.joget.apps.app.lib.BeanShellOverviewTool", HASH = "org.joget.apps.app.lib.HashVariableOverviewTool";
    assert.strictEqual(load({body: {"form:a": item(BSH, HASH), "process:p": item(BSH, BSH), "form:b": item()}}), 3);
    assert.strictEqual(load({body: {"form:a": item(HASH)}}), 0);
    assert.strictEqual(load({body: {}}), null);
    assert.strictEqual(load({fail: true}), null);
});
