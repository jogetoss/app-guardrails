"use strict";
const test = require("node:test");
const assert = require("node:assert");
const Engine = require("../../main/resources/resources/js/problems-engine.js");
require("../../main/resources/resources/js/problems-form-rules.js");

const TEXT = "org.joget.apps.form.lib.TextField";
const field = (id, cls) => ({className: cls || TEXT, properties: {id: id, label: id}});
const form = (elements, props) => ({
    className: "org.joget.apps.form.model.Form",
    properties: Object.assign({id: "leave", tableName: "leave"}, props || {}),
    elements: [{className: "org.joget.apps.form.model.Section", properties: {id: "section1"},
        elements: [{className: "org.joget.apps.form.model.Column", properties: {width: "100%"}, elements: elements}]}]
});
const run = (data) => Engine.check("form", data);
const ids = (issues) => issues.map((i) => i.ruleId);

test("a clean form has no issues", () => {
    assert.deepStrictEqual(run(form([field("name"), field("start_date"), field("reason")])), []);
});

test("1 column name too long: error past the limit, warning near it", () => {
    const long = "a".repeat(62); // c_ + 62 = 64 > 63
    let issues = run(form([field(long)]));
    assert.deepStrictEqual(ids(issues), ["form.columnNameTooLong"]);
    assert.strictEqual(issues[0].severity, "error");
    assert.deepStrictEqual(issues[0].path, [0, 0, 0]);
    assert.strictEqual(run(form([field("a".repeat(61))]))[0].severity, "warning"); // 63 = at the limit, still allowed
    assert.strictEqual(run(form([field("a".repeat(49))]))[0].severity, "warning");                       // 51 > 50
    assert.deepStrictEqual(run(form([field("a".repeat(48))])), []);                                       // 50
});

test("2 table name too long", () => {
    assert.deepStrictEqual(ids(run(form([field("a")], {tableName: "t".repeat(57)}))), ["form.tableNameTooLong"]);
    assert.strictEqual(run(form([field("a")], {tableName: "t".repeat(57)}))[0].severity, "error");
    assert.strictEqual(run(form([field("a")], {tableName: "t".repeat(56)}))[0].severity, "warning");
    assert.deepStrictEqual(run(form([field("a")], {tableName: "t".repeat(43)})), []);
    assert.deepStrictEqual(run(form([field("a")], {tableName: ""})), []);
});

test("3 bad characters: error, hyphen only a warning", () => {
    assert.strictEqual(run(form([field("first name")]))[0].severity, "error");
    assert.strictEqual(run(form([field("a.b")]))[0].ruleId, "form.badIdCharacters");
    assert.strictEqual(run(form([field("é")]))[0].severity, "error");
    const hy = run(form([field("first-name")]));
    assert.deepStrictEqual([hy[0].ruleId, hy[0].severity], ["form.badIdCharacters", "warning"]);
});

test("4 digit-first ids are a warning; reserved words an info for DX 9", () => {
    const d = run(form([field("1st")]));
    assert.deepStrictEqual(ids(d), ["form.rewrittenId"]);
    assert.strictEqual(d[0].severity, "warning");
    assert.ok(/still c_1st/.test(d[0].message));
    ["class", "True", "null"].forEach((r) => {
        const x = run(form([field(r)]));
        assert.deepStrictEqual([x[0].ruleId, x[0].severity], ["form.rewrittenId", "info"]);
        assert.ok(/DX 9/.test(x[0].message));
    });
    assert.deepStrictEqual(run(form([field("classes"), field("nullable")])), []);
});

test("5 built-in column names: info; a field called id is fine", () => {
    ["createdBy", "DATECREATED", "modifiedByName"].forEach((b) => {
        const r = run(form([field(b)]));
        assert.deepStrictEqual(ids(r), ["form.builtInColumn"]);
        assert.strictEqual(r[0].severity, "info");
    });
    assert.deepStrictEqual(run(form([field("id"), field("ID")])).filter((i) => i.ruleId === "form.builtInColumn"), []);
    assert.deepStrictEqual(run(form([field("identifier")])), []);
});

test("6 case-only duplicates are flagged on both fields", () => {
    const issues = run(form([field("Name"), field("name")]));
    assert.deepStrictEqual(ids(issues), ["form.caseOnlyDuplicate", "form.caseOnlyDuplicate"]);
    assert.deepStrictEqual(issues.map((i) => i.elementId).sort(), ["Name", "name"]);
});

test("7 exact duplicates: the second and later are flagged, with their occurrence", () => {
    const issues = run(form([field("a"), field("b"), field("a"), field("a")]));
    const dups = issues.filter((i) => i.ruleId === "form.duplicateId");
    assert.deepStrictEqual(dups.map((i) => i.path.join(",")), ["0,0,2", "0,0,3"]);
    assert.deepStrictEqual(dups.map((i) => i.occurrence), [1, 2]);
    assert.ok(!issues.some((i) => i.ruleId === "form.caseOnlyDuplicate"));
});

test("7 a section, custom HTML or button sharing an id with a field is not a duplicate", () => {
    assert.ok(!ids(run(form([field("section1")]))).includes("form.duplicateId"));
    const html = "org.joget.apps.form.lib.CustomHTML";
    assert.ok(!ids(run(form([field("note", html), field("note", html), field("note")]))).includes("form.duplicateId"));
});

test("7 duplicates in sections shown for different values are a warning, not an error", () => {
    const section = (id, ctl, val, kids) => ({className: "org.joget.apps.form.model.Section", properties: {id: id, visibilityControl: ctl, visibilityValue: val},
        elements: [{className: "org.joget.apps.form.model.Column", properties: {}, elements: kids}]});
    const d = {className: "x.Form", properties: {id: "opp", tableName: "opp"}, elements: [
        section("s1", "type", "a", [field("account")]), section("s2", "type", "b", [field("account")])]};
    const r = run(d).filter((i) => i.ruleId === "form.duplicateId");
    assert.deepStrictEqual(r.map((i) => i.severity), ["warning"]);
    // two copies in the SAME conditional section are a real duplicate
    const same = {className: "x.Form", properties: {id: "opp", tableName: "opp"}, elements: [
        section("s1", "type", "a", [field("account"), field("account")])]};
    assert.deepStrictEqual(run(same).filter((i) => i.ruleId === "form.duplicateId").map((i) => i.severity), ["error"]);
    // one of the two always shown: still an error
    d.elements[1].properties.visibilityControl = "";
    assert.deepStrictEqual(run(d).filter((i) => i.ruleId === "form.duplicateId").map((i) => i.severity), ["error"]);
});

test("8 an element with the form's id", () => {
    assert.deepStrictEqual(ids(run(form([field("leave")]))), ["form.idSameAsForm"]);
});

test("9 column count: warning above 80, error above 150, buttons and sections not counted", () => {
    const many = (n) => Array.from({length: n}, (_, i) => field("f" + i));
    assert.deepStrictEqual(run(form(many(80))), []);
    let w = run(form(many(81)));
    assert.deepStrictEqual([w[0].ruleId, w[0].severity], ["form.tooManyColumns", "warning"]);
    assert.deepStrictEqual(run(form(many(150).concat([field("go", "org.joget.apps.form.lib.SubmitButton")]))).map((i) => i.severity), ["warning"]);
    const e = run(form(many(151)));
    assert.deepStrictEqual([e[0].ruleId, e[0].severity], ["form.tooManyColumns", "error"]);
});

test("9 the thresholds can be changed", () => {
    const many = Array.from({length: 11}, (_, i) => field("f" + i));
    const issues = Engine.check("form", form(many), Object.assign({}, Engine.optionsFor("form"), {columnCountWarn: 10, columnCountError: 20}));
    assert.deepStrictEqual(issues.map((i) => i.severity), ["warning"]);
});

test("non-stored elements are not checked for column rules", () => {
    const long = "b".repeat(70);
    const d = form([field(long, "org.joget.apps.form.lib.CustomHTML"), field(long + "g", "org.joget.apps.form.lib.Grid"), field(long + "s", "org.joget.apps.form.lib.SubForm"), field("id", "org.joget.apps.form.lib.SubmitButton")]);
    assert.deepStrictEqual(run(d), []);
});

test("errors come before warnings; a failing rule does not stop the others", () => {
    const issues = run(form([field("1st"), field("a b")]));
    assert.deepStrictEqual(issues.map((i) => i.severity), ["error", "warning"]);
    Engine.register("form", "form.broken", () => {
        throw new Error("boom");
    });
    const again = run(form([field("a b")]));
    assert.ok(again.some((i) => i.ruleId === "form.badIdCharacters"));
    assert.ok(again.some((i) => i.ruleId === "form.broken" && i.severity === "info"));
    Engine.unregister("form", "form.broken");
});

test("odd input does not throw", () => {
    assert.deepStrictEqual(Engine.check("form", null), []);
    assert.deepStrictEqual(Engine.check("form", {}), []);
    assert.doesNotThrow(() => run({elements: [null, 5, {properties: null}, {elements: "x"}]}));
});
