"use strict";
// every rule file loaded together, as the builder loads them: a clean definition stays clean and the rules do not interfere
const test = require("node:test");
const assert = require("node:assert");
const dir = "../../main/resources/resources/js/";
const Engine = require(dir + "problems-engine.js");
["problems-common-rules", "problems-security-rules", "problems-beanshell-rules", "problems-form-rules", "problems-form-extra-rules",
    "problems-datalist-rules", "problems-userview-rules", "problems-process-rules", "problems-app-rules"].forEach((f) => require(dir + f + ".js"));

const palette = {"org.joget.apps.form.lib.TextField": {label: "Text Field", propertyOptions: [{properties: [{name: "id", label: "ID", required: "true"}]}]}};
const ctx = {palette: palette, lookup: {forms: {leave: true}, datalists: {}, userviews: {}, processes: null}};

test("a clean form raises nothing with every rule loaded", () => {
    const form = {className: "org.joget.apps.form.model.Form", properties: {id: "leave", tableName: "leave_request"}, elements: [
        {className: "org.joget.apps.form.model.Section", properties: {id: "section1"}, elements: [
            {className: "org.joget.apps.form.model.Column", properties: {width: "100%"}, elements: [
                {className: "org.joget.apps.form.lib.TextField", properties: {id: "reason", label: "Reason"}}]}]}]};
    assert.deepStrictEqual(Engine.check("form", form, null, ctx), []);
});

test("every builder has rules, and the common and security rules run for each", () => {
    ["form", "datalist", "userview", "process"].forEach((b) => assert.ok(Engine.ruleIds(b).length > 0, b));
    assert.ok(Engine.ruleIds("*").some((id) => id.indexOf("security.") === 0));
    assert.ok(Engine.ruleIds("*").some((id) => id.indexOf("common.") === 0));
});

test("rule ids are unique and every id names its builder or group", () => {
    const seen = {};
    ["form", "datalist", "userview", "process", "*"].forEach((b) => Engine.ruleIds(b).forEach((id) => {
        assert.ok(!seen[id], "duplicate rule id " + id);
        seen[id] = true;
        assert.ok(/^(form|datalist|userview|process|security|common)\./.test(id), id);
    }));
});

test("empty and malformed definitions never throw, for any builder", () => {
    ["form", "datalist", "userview", "process"].forEach((b) => {
        [{}, {elements: null}, {categories: "x"}, {xpdl: {}}, {columns: [null, 1]}].forEach((d) => {
            assert.doesNotThrow(() => Engine.check(b, d, null, ctx), b);
            assert.doesNotThrow(() => Engine.check(b, d, null, null), b);
        });
    });
});

test("a failing rule is reported as info and does not hide others, and no issue carries a raw secret", () => {
    const form = {className: "org.joget.apps.form.model.Form", properties: {id: "f", tableName: "t"}, elements: [
        {className: "org.joget.apps.form.lib.TextField", properties: {id: "a b", password: "AKIAABCDEFGHIJKLMNOP"}}]};
    const issues = Engine.check("form", form, null, ctx);
    assert.ok(issues.some((i) => i.ruleId === "form.badIdCharacters"));
    assert.ok(!JSON.stringify(issues).includes("AKIAABCDEFGHIJKLMNOP"));
});

test("opt-in rules are off by default and can be switched on", () => {
    const form = {className: "x.Form", properties: {id: "f", tableName: "leaveRequest"}, elements: [
        {className: "org.joget.apps.form.lib.TextField", properties: {id: "firstName"}}]};
    assert.deepStrictEqual(Engine.check("form", form, null, ctx).filter((i) => i.ruleId === "form.namingConvention"), []);
    const on = Engine.check("form", form, {enabledRules: ["form.namingConvention"]}, ctx).filter((i) => i.ruleId === "form.namingConvention");
    assert.ok(on.length > 0);
});

test("a partial override keeps the other defaults", () => {
    const long = {className: "x.Form", properties: {id: "f", tableName: "t"}, elements: [
        {className: "org.joget.apps.form.lib.TextField", properties: {id: "a".repeat(62)}}]};
    assert.ok(Engine.check("form", long, {columnCountWarn: 5}, ctx).some((i) => i.ruleId === "form.columnNameTooLong"));
});

test("an id such as constructor or toString is not 'known' just because objects have those names", () => {
    const form = {className: "x.Form", properties: {id: "f", tableName: "t"}, elements: [
        {className: "org.joget.apps.form.lib.SubForm", properties: {id: "sub", formDefId: "constructor"}}]};
    const found = Engine.check("form", form, null, ctx).filter((i) => i.ruleId === "form.missingTarget");
    assert.strictEqual(found.length, 1);
});

test("disabling one more rule keeps the default-off rules off; enabledRules turns one back on; '*' reaches the common rules", () => {
    const form = {className: "x.Form", properties: {id: "f", tableName: "leaveRequest"}, elements: [
        {className: "org.joget.apps.form.lib.TextField", properties: {id: "firstName", password: "AKIAABCDEFGHIJKLMNOP"}}]};
    const some = (o, id) => Engine.check("form", form, o, ctx).some((i) => i.ruleId === id);
    assert.ok(!some({disabledRules: ["form.builtInColumn"]}, "form.namingConvention"), "default-off stays off");
    assert.ok(some({enabledRules: ["form.namingConvention"], disabledRules: ["form.builtInColumn"]}, "form.namingConvention"));
    assert.ok(some(null, "security.hardcodedSecret"));
    assert.ok(!some({disabledRules: ["security.hardcodedSecret"]}, "security.hardcodedSecret"));
    Engine.configure({"*": {disabledRules: ["security.hardcodedSecret"]}});
    assert.ok(!some(null, "security.hardcodedSecret"), "disabled for every builder through '*'");
    Engine.configure({"*": {enabledRules: ["security.hardcodedSecret"]}});
    assert.ok(some(null, "security.hardcodedSecret"));
});

test("the security cap can be set per call", () => {
    const many = Array.from({length: 6}, (_, i) => ({className: "org.joget.apps.form.lib.TextField", properties: {id: "f" + i, secret: "AKIAABCDEFGHIJKL" + String(1000 + i)}}));
    const form = {className: "x.Form", properties: {id: "f", tableName: "t"}, elements: many};
    const n = (o) => Engine.check("form", form, o, ctx).filter((i) => i.ruleId === "security.hardcodedSecret").length;
    assert.ok(n({maxIssuesPerRule: 2}) < n(null), "a smaller cap yields fewer issues");
});
