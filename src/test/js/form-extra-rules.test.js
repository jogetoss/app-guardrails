"use strict";
const test = require("node:test");
const assert = require("node:assert");
const Engine = require("../../main/resources/resources/js/problems-engine.js");
require("../../main/resources/resources/js/problems-form-extra-rules.js");

const LIB = "org.joget.apps.form.lib.";
const ENT = "org.joget.plugin.enterprise.";
const el = (id, cls, props) => ({className: cls.indexOf(".") < 0 ? LIB + cls : cls, properties: Object.assign({id: id, label: id}, props || {})});
const form = (elements, props) => ({
    className: "org.joget.apps.form.model.Form",
    properties: Object.assign({id: "leave", tableName: "leave"}, props || {}),
    elements: [{className: LIB.replace("lib.", "model.") + "Section", properties: {id: "section1"},
        elements: [{className: "org.joget.apps.form.model.Column", properties: {width: "100%"}, elements: elements}]}]
});
const LOOKUP = {forms: {leave: true, staff: true}, datalists: {list_staff: true}, userviews: {}, processes: {}};
const run = (data, lookup) => Engine.check("form", data, null, {palette: null, lookup: lookup === undefined ? LOOKUP : lookup});
const only = (issues, id) => issues.filter((i) => i.ruleId === id);
const opts = (n) => Array.from({length: n}, (_, i) => ({value: "v" + i, label: "L" + i}));
const binder = (cls, props) => ({className: cls, properties: props || {}});

// the opt-in rules are switched on here so they are tested
Engine.configure({form: {enabledRules: ["form.namingConvention"]}});

test("only the extra rules are loaded here", () => {
    assert.deepStrictEqual(Engine.ruleIds("form").sort(),
        ["form.inlineOptionsNoBinder", "form.missingTarget", "form.namingConvention", "form.noOptions", "form.uploadUnrestricted"]);
    assert.strictEqual(Engine.defaults.form.inlineOptionsWarn, 10);
});

test("a clean form has no issues", () => {
    const d = form([el("name", "TextField"), el("doc", "FileUpload", {maxSize: "1024"}),
        el("type", "SelectBox", {options: opts(3)}),
        el("dept", "SelectBox", {optionsBinder: binder(LIB + "FormOptionsBinder", {formDefId: "staff"})}),
        el("sub", "SubForm", {formDefId: "staff"})]);
    assert.deepStrictEqual(run(d), []);
});

test("uploadUnrestricted: neither size nor type; either one set is deliberate", () => {
    let i = only(run(form([el("doc", "FileUpload"), el("pic", ENT + "ImageUpload", {maxSize: " ", fileType: ""})])), "form.uploadUnrestricted");
    assert.deepStrictEqual(i.map((x) => [x.elementId, x.severity]), [["doc", "warning"], ["pic", "warning"]]);
    assert.deepStrictEqual(i[0].path, [0, 0, 0]);
    assert.deepStrictEqual(run(form([el("a", "FileUpload", {maxSize: "10"}), el("b", "FileUpload", {fileType: ".pdf"})])), []);
    assert.deepStrictEqual(run(form([el("c", "TextField")])), []);
});

test("inlineOptionsNoBinder: 10 or more inline options and no binder", () => {
    let i = only(run(form([el("a", "SelectBox", {options: opts(10)}), el("b", "Radio", {options: opts(12)}), el("c", "CheckBox", {options: opts(9)})])), "form.inlineOptionsNoBinder");
    assert.deepStrictEqual(i.map((x) => [x.elementId, x.severity]), [["a", "info"], ["b", "info"]]);
    assert.deepStrictEqual(only(run(form([el("a", "SelectBox", {options: opts(20), optionsBinder: binder(LIB + "FormOptionsBinder", {formDefId: "staff"})})])), "form.inlineOptionsNoBinder"), []);
    const custom = Engine.check("form", form([el("a", "SelectBox", {options: opts(5)})]), Object.assign({}, Engine.optionsFor("form"), {inlineOptionsWarn: 5}));
    assert.strictEqual(only(custom, "form.inlineOptionsNoBinder").length, 1);
});

test("noOptions: no options and no binder", () => {
    let i = only(run(form([el("a", "SelectBox"), el("b", "Radio", {options: [], optionsBinder: {className: "", properties: {}}}), el("c", "CheckBox", {options: opts(1)})])), "form.noOptions");
    assert.deepStrictEqual(i.map((x) => [x.elementId, x.severity]), [["a", "warning"], ["b", "warning"]]);
    assert.deepStrictEqual(only(run(form([el("a", "SelectBox", {optionsBinder: binder(ENT + "JdbcOptionsBinder", {sql: "select 1"})})])), "form.noOptions"), []);
    assert.deepStrictEqual(only(run(form([el("a", ENT + "PopupSelectBox")])), "form.noOptions"), []);
});

test("namingConvention: table and field ids not snake_case, info only", () => {
    const i = run(form([el("firstName", "TextField"), el("last_name", "TextField")], {tableName: "LeaveForm"}));
    assert.deepStrictEqual(i.map((x) => [x.ruleId, x.elementId, x.severity]),
        [["form.namingConvention", "", "info"], ["form.namingConvention", "firstName", "info"]]);
    assert.match(i[1].fix, /first_name/);
});

test("namingConvention exclusions: reserved columns, sections, columns, bad characters, blank table", () => {
    const d = form([el("dateCreated", "TextField"), el("a-b", "TextField"), el("a b", "TextField")], {tableName: ""});
    d.elements[0].properties.id = "Section1";
    assert.deepStrictEqual(run(d), []);
});

test("missingTarget: subform, grids, options and multirow binders naming a missing form or list", () => {
    const d = form([
        el("s", "SubForm", {formDefId: "gone"}),
        el("g", ENT + "FormGrid", {formDefId: "gone2"}),
        el("lg", ENT + "ListGrid", {formDefId: "", listId: "no_list"}),
        el("o", "SelectBox", {optionsBinder: binder(LIB + "FormOptionsBinder", {formDefId: "gone3"})}),
        el("grid", "Grid", {loadBinder: binder(ENT + "MultirowFormBinder", {formDefId: "gone4"})})
    ], {storeBinder: binder(ENT + "MultirowFormBinder", {formDefId: "gone5"})});
    const i = only(run(d), "form.missingTarget");
    assert.deepStrictEqual(i.map((x) => [x.elementId, x.severity]),
        [["", "error"], ["s", "error"], ["g", "error"], ["lg", "error"], ["o", "error"], ["grid", "error"]]);
    assert.match(i[3].message, /list "no_list"/);
    assert.deepStrictEqual(i[1].path, [0, 0, 0]);
});

test("missingTarget skips blank, hash variables, existing targets, unknown classes, and a null lookup", () => {
    const d = form([
        el("s", "SubForm", {formDefId: "#requestParam.f#"}),
        el("t", "SubForm", {formDefId: ""}),
        el("u", "SubForm", {formDefId: "staff"}),
        el("v", "com.example.MySubForm", {formDefId: "gone"}),
        el("w", "SelectBox", {options: opts(1), formDefId: "gone"})
    ]);
    assert.deepStrictEqual(run(d), []);
    assert.deepStrictEqual(run(form([el("s", "SubForm", {formDefId: "gone"})]), null), []);
});

test("occurrence follows the id", () => {
    const i = only(run(form([el("doc", "FileUpload", {maxSize: "1"}), el("doc", "FileUpload")])), "form.uploadUnrestricted");
    assert.deepStrictEqual(i.map((x) => x.occurrence), [1]);
});

test("odd input does not throw or report a crashed rule", () => {
    const weird = {properties: {tableName: 5, storeBinder: "x"}, elements: [null, 7, {className: LIB + "SelectBox", properties: {options: "x", optionsBinder: 3}},
        {className: LIB + "SubForm", properties: null}, {className: LIB + "FileUpload"}]};
    const i = run(weird);
    assert.ok(!i.some((x) => /could not run/.test(x.message)), JSON.stringify(i));
});
