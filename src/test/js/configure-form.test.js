"use strict";
// the Configure form (Manage Plugins) is generated from the rules; it must match them and be applied by the page
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const P = require("../../../scripts/properties.js");
const Engine = require("../../main/resources/resources/js/problems-engine.js");
fs.readdirSync(path.join(__dirname, "../../main/resources/resources/js")).filter((f) => /-rules\.js$/.test(f)).forEach((f) => require("../../main/resources/resources/js/" + f));

test("the Configure form is up to date: run node scripts/properties.js", () => {
    assert.strictEqual(fs.readFileSync(P.OUT, "utf8"), JSON.stringify(P.build(), null, 4) + "\n");
});

const props = () => P.build().reduce((all, page) => all.concat(page.properties), []);

test("every rule can be switched off and every default-off rule can be switched on", () => {
    const off = props().filter((p) => /^disabledRules_/.test(p.name)).reduce((all, p) => all.concat(p.options.map((o) => o.value)), []);
    const on = props().find((p) => p.name === "enabledRules").options.map((o) => o.value);
    ["form", "datalist", "userview", "process", "app", "*"].forEach((b) => Engine.ruleIds(b).forEach((id) => assert.ok(off.indexOf(id) >= 0, id)));
    assert.ok(on.length >= 4);
    on.forEach((id) => assert.ok(off.indexOf(id) >= 0, id));
    assert.strictEqual(off.length, new Set(off).size, "a rule is listed twice");
});

test("every limit in the form exists in the engine and has a name the plugin accepts", () => {
    const limits = props().filter((p) => /^limit_/.test(p.name));
    assert.strictEqual(limits.length, P.LIMITS.length);
    limits.forEach((p) => {
        assert.ok(/^limit_[a-z]+_[A-Za-z]+$/.test(p.name), p.name);
        const [, b, n] = p.name.split("_");
        assert.ok(Engine.defaults[b] && Engine.defaults[b][n] > 0, p.name + " has no default in the engine");
        assert.ok(new RegExp(p.regex_validation).test("12") && !new RegExp(p.regex_validation).test("0") && !new RegExp(p.regex_validation).test("1234567890"));
    });
});

test("a short summary stops at a clause, not mid-word", () => {
    assert.strictEqual(P.summary("Forms in the app"), "Forms in the app");
    assert.strictEqual(P.summary("An ID with spaces, dots or accents (error), or a hyphen (warning)"), "An ID with spaces, dots or accents");
    assert.ok(P.summary("x ".repeat(100)).length <= 80);
});

test("every rule has a row in the README, so the form can say what it does", () => {
    const text = P.describe();
    ["form", "datalist", "userview", "process", "app", "*"].forEach((b) => Engine.ruleIds(b).forEach((id) => assert.ok(text[id], "README has no row for " + id)));
});

test("the English bundle of the form is up to date: run node scripts/properties.js", () => {
    assert.strictEqual(fs.readFileSync(P.BUNDLE_FILE, "utf8"), P.bundleText());
});

test("every label in the form is in the English bundle", () => {
    const bundle = fs.readFileSync(P.BUNDLE_FILE, "utf8");
    const keys = fs.readFileSync(P.OUT, "utf8").match(/@@[^@]+@@/g).map((k) => k.slice(2, -2));
    keys.forEach((k) => assert.ok(new RegExp("^" + k.replace(/\./g, "\\.") + "=", "m").test(bundle), k));
});

test("the saved settings reach configure and switch a rule on and a limit", () => {
    const ftl = fs.readFileSync(path.join(__dirname, "../../main/resources/templates/AppGuardrails.ftl"), "utf8");
    assert.ok(ftl.indexOf("BuilderProblems.applySettings(window.BuilderProblemsSettings)") > 0);
    Engine.configure({"*": {enabledRules: ["form.namingConvention"], disabledRules: ["security.plainHttp"]}, form: {columnCountWarn: 60}});
    const o = Engine.optionsFor("form");
    assert.ok(o.disabledRules.indexOf("form.namingConvention") < 0);
    assert.ok(o.disabledRules.indexOf("security.plainHttp") >= 0);
    assert.strictEqual(o.columnCountWarn, 60);
    Engine.configure({"*": {enabledRules: [], disabledRules: []}, form: {columnCountWarn: 80}});
});

test("every rule id in the form matches the pattern the plugin accepts", () => {
    const form = JSON.parse(fs.readFileSync(require("../../../scripts/properties.js").OUT, "utf8"));
    form.forEach((page) => page.properties.filter((p) => p.options).forEach((p) =>
        p.options.forEach((o) => assert.ok(/^[a-z]+\.[A-Za-z]+$/.test(o.value), o.value))));
});

const LOCALES = fs.readdirSync(path.dirname(P.BUNDLE_FILE)).map((f) => /^appGuardrailsConfig_(.+)\.properties$/.exec(f)).filter((m) => m && m[1] !== "en");
const keysOf = (file) => fs.readFileSync(file, "utf8").split("\n").filter((l) => /^[^#\s][^=]*=/.test(l)).map((l) => l.slice(0, l.indexOf("=")));

test("the form is translated into every language of the rule messages, with the same keys", () => {
    const rules = fs.readdirSync(path.dirname(P.BUNDLE_FILE)).map((f) => /^appGuardrails_(.+)\.properties$/.exec(f)).filter(Boolean).map((m) => m[1]).sort();
    assert.deepStrictEqual(LOCALES.map((m) => m[1]).sort(), rules);
    const base = keysOf(P.BUNDLE_FILE).sort();
    LOCALES.forEach((m) => assert.deepStrictEqual(keysOf(path.join(path.dirname(P.BUNDLE_FILE), m[0])).sort(), base, m[1]));
});

const valuesOf = (file) => {
    const out = {};
    fs.readFileSync(file, "utf8").split("\n").filter((l) => /^[^#\s][^=]*=/.test(l)).forEach((l) => (out[l.slice(0, l.indexOf("="))] = l.slice(l.indexOf("=") + 1)));
    return out;
};

test("a rule label says what it finds and does not show the rule id", () => {
    [P.BUNDLE_FILE].concat(LOCALES.map((m) => path.join(path.dirname(P.BUNDLE_FILE), m[0]))).forEach((file) => Object.entries(valuesOf(file)).filter(([k]) => /\.rule\./.test(k)).forEach(([k, v]) => {
        assert.ok(!/^[a-z]+\.[A-Za-z]+/.test(v) && v.indexOf(k.split(".rule.")[1]) < 0, file + " " + k);
    }));
});

test("English has a file of its own, so a server in another language does not translate an English console", () => {
    assert.strictEqual(fs.readFileSync(P.BUNDLE_FILE.replace(".properties", "_en.properties"), "utf8"), P.bundleText());
});

test("a translation is not left in English, and every rule has its own label", () => {
    const en = valuesOf(P.BUNDLE_FILE);
    const rules = Object.keys(en).filter((k) => /\.rule\./.test(k));
    assert.strictEqual(new Set(rules.map((k) => en[k])).size, rules.length, "two rules share one label");
    LOCALES.forEach((m) => {
        const t = valuesOf(path.join(path.dirname(P.BUNDLE_FILE), m[0]));
        Object.keys(en).forEach((k) => assert.notStrictEqual(t[k], P.escape(en[k]), m[1] + " " + k + " is still English"));
    });
});

test("every limit of the form is named in the rules beyond its default, so it is read by one", () => {
    const rules = fs.readdirSync(path.join(__dirname, "../../main/resources/resources/js")).filter((f) => /-rules\.js$|-engine\.js$/.test(f))
        .map((f) => fs.readFileSync(path.join(__dirname, "../../main/resources/resources/js", f), "utf8")).join("\n");
    // once in the defaults and once where a rule uses it
    P.LIMITS.forEach((l) => assert.ok(rules.split(l[1]).length - 1 >= 2, l[1] + " is not read by any rule"));
});

test("applying the saved settings again clears what was cleared since", () => {
    Engine.applySettings({"*": {enabledRules: [], disabledRules: ["security.plainHttp"]}, form: {columnCountWarn: 3}});
    assert.strictEqual(Engine.optionsFor("form").columnCountWarn, 3);
    Engine.applySettings({"*": {enabledRules: [], disabledRules: []}});
    assert.strictEqual(Engine.optionsFor("form").columnCountWarn, 80);
    assert.ok(Engine.optionsFor("form").disabledRules.indexOf("security.plainHttp") < 0);
});
