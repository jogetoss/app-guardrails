"use strict";
const test = require("node:test");
const assert = require("node:assert");
const Engine = require("../../main/resources/resources/js/problems-engine.js");
require("../../main/resources/resources/js/problems-datalist-rules.js");

const DL = "org.joget.apps.datalist.lib.";
const ENT = "org.joget.plugin.enterprise.";
const FORM_BINDER = {className: DL + "FormRowDataListBinder", properties: {formDefId: "leave"}};
const col = (name, extra) => Object.assign({id: "column_" + name, name: name, label: name, hidden: "false", sortable: "false"}, extra || {});
const filter = (name, type, extra) => Object.assign({id: "filter_" + name, name: name, label: name,
    type: type === undefined ? {className: DL + "TextFieldDataListFilterType", properties: {filterSelection: "String"}} : type}, extra || {});
const list = (over) => Object.assign({id: "list_leave", name: "Leave", binder: FORM_BINDER,
    columns: [col("name"), col("start_date")], rowActions: [], actions: [], filters: []}, over || {});
const LOOKUP = {forms: {leave: true, staff: true}, datalists: {list_leave: true, list_staff: true}, userviews: {}, processes: {}};
const run = (data, lookup) => Engine.check("datalist", data, null, {palette: null, lookup: lookup === undefined ? LOOKUP : lookup});
const only = (issues, id) => issues.filter((i) => i.ruleId === id);
const jdbcFilter = (name, sql) => filter(name, {className: ENT + "SelectBoxDataListFilterType",
    properties: {optionsBinder: {className: ENT + "JdbcOptionsBinder", properties: {sql: sql}}}});

// the opt-in rules are switched on here so they are tested
Engine.configure({datalist: {enabledRules: ["datalist.textFilterLike"]}});

test("rules and thresholds are registered", () => {
    assert.deepStrictEqual(Engine.ruleIds("datalist").sort(), ["datalist.duplicateColumnId", "datalist.missingTarget",
        "datalist.noBinder", "datalist.noColumns", "datalist.textFilterLike", "datalist.tooManyColumns", "datalist.unboundedSql"]);
    assert.strictEqual(Engine.defaults.datalist.maxVisibleColumns, 12);
    assert.strictEqual(Engine.defaults.form.maxIdentifierLength, 63); // merged, not replaced
});

test("a clean list has no issues", () => {
    assert.deepStrictEqual(run(list({filters: [filter("name"), jdbcFilter("dept", "SELECT id, name FROM dept WHERE active = 1")],
        rowActions: [{id: "rowAction_0", className: DL + "FormRowDeleteDataListAction", properties: {label: "Delete", formDefId: "leave"}}]})), []);
});

test("noBinder: the default new list, and noColumns waits for a binder", () => {
    const fresh = {id: "x", binder: {name: "", className: "", properties: {}}, columns: [], filters: [], actions: [], rowActions: []};
    const i = run(fresh);
    assert.deepStrictEqual(i.map((x) => [x.ruleId, x.severity]), [["datalist.noBinder", "warning"]]);
    assert.deepStrictEqual(run(Object.assign(fresh, {binder: undefined})).map((x) => x.ruleId), ["datalist.noBinder"]);
});

test("noColumns: a binder but no columns", () => {
    assert.deepStrictEqual(run(list({columns: []})).map((x) => [x.ruleId, x.severity, x.elementId]), [["datalist.noColumns", "warning", ""]]);
    assert.deepStrictEqual(run(list({columns: undefined})).map((x) => x.ruleId), ["datalist.noColumns"]);
});

test("duplicateColumnId: same id is an error on the copy; same field shown twice is info", () => {
    const i = run(list({columns: [col("name"), col("start_date"), col("name")]}));
    assert.deepStrictEqual(i.map((x) => [x.ruleId, x.severity, x.elementId, x.occurrence, x.path.join(",")]), [
        ["datalist.duplicateColumnId", "error", "column_name", 1, "columns,2"],
        ["datalist.duplicateColumnId", "info", "column_name", 1, "columns,2"]]);
    const sameField = run(list({columns: [col("name"), col("name", {id: "column_9"})]}));
    assert.deepStrictEqual(sameField.map((x) => [x.severity, x.elementId]), [["info", "column_9"]]);
});

test("tooManyColumns: counts visible columns only, display columns by their properties", () => {
    const many = (n) => Array.from({length: n}, (_, i) => col("c" + i));
    assert.deepStrictEqual(run(list({columns: many(12)})), []);
    const i = run(list({columns: many(13)}));
    assert.deepStrictEqual(i.map((x) => [x.ruleId, x.severity]), [["datalist.tooManyColumns", "warning"]]);
    assert.deepStrictEqual(run(list({columns: many(12).concat([col("h", {hidden: "TRUE"})])})), []);
    const display = {id: "column_x", className: DL + "RowNumberColumn", properties: {id: "column_x", label: "No", hidden: "true"}};
    assert.deepStrictEqual(run(list({columns: many(12).concat([display])})), []);
    display.properties.hidden = "false";
    assert.strictEqual(only(run(list({columns: many(12).concat([display])})), "datalist.tooManyColumns").length, 1);
    const custom = Engine.check("datalist", list(), Object.assign({}, Engine.optionsFor("datalist"), {maxVisibleColumns: 1}), {});
    assert.strictEqual(only(custom, "datalist.tooManyColumns").length, 1);
});

test("textFilterLike: text filter with no search option, or no type at all, on a form data binder", () => {
    const i = run(list({filters: [filter("a", {className: DL + "TextFieldDataListFilterType", properties: {filterSelection: ""}}),
        filter("b", {className: DL + "TextFieldDataListFilterType"}), filter("c", null), filter("d", {className: "", properties: {}}),
        filter("e"), filter("f", {className: ENT + "SelectBoxDataListFilterType", properties: {}}), filter("", null)]}));
    assert.deepStrictEqual(i.map((x) => [x.ruleId, x.severity, x.elementId]), [
        ["datalist.textFilterLike", "info", "filter_a"], ["datalist.textFilterLike", "info", "filter_b"],
        ["datalist.textFilterLike", "info", "filter_c"], ["datalist.textFilterLike", "info", "filter_d"]]);
    assert.deepStrictEqual(i[0].path, ["filters", 0]);
    const adv = run(list({binder: {className: ENT + "AdvancedFormRowDataListBinder", properties: {formDefId: "leave"}}, filters: [filter("a", null)]}));
    assert.strictEqual(adv.length, 1);
    assert.deepStrictEqual(run(list({binder: {className: ENT + "JdbcDataListBinder", properties: {sql: "select * from x"}}, filters: [filter("a", null)]})), []);
});

test("unboundedSql: a filter's JDBC options binder with no row bound, and SELECT *", () => {
    const i = run(list({filters: [jdbcFilter("a", "SELECT * FROM dept"), jdbcFilter("b", "select id, name from dept where 1=1"),
        jdbcFilter("c", "SELECT * FROM dept WHERE active = 1"), jdbcFilter("d", "SELECT id FROM dept LIMIT 50")]}));
    assert.deepStrictEqual(i.map((x) => [x.severity, x.elementId]), [
        ["warning", "filter_a"], ["warning", "filter_b"], ["info", "filter_a"], ["info", "filter_c"]]);
    assert.ok(i.every((x) => x.ruleId === "datalist.unboundedSql"));
});

test("unboundedSql leaves the list's own JDBC binder, blank SQL and non-JDBC binders alone", () => {
    assert.deepStrictEqual(run(list({binder: {className: ENT + "JdbcDataListBinder", properties: {sql: "SELECT * FROM t"}}})), []);
    assert.deepStrictEqual(run(list({filters: [jdbcFilter("a", "  "),
        filter("b", {className: ENT + "SelectBoxDataListFilterType", properties: {optionsBinder: {className: "org.joget.apps.form.lib.FormOptionsBinder", properties: {formDefId: "staff", sql: "SELECT * FROM x"}}}})]})), []);
});

test("missingTarget: binder, row action, column action, formatter and filter options binder", () => {
    const i = run(list({binder: {className: DL + "FormRowDataListBinder", properties: {formDefId: "gone"}},
        columns: [col("name", {action: {className: DL + "FormRowDeleteDataListAction", properties: {formDefId: "gone2"}}}),
            col("pic", {format: {className: DL + "ImageFormatter", properties: {formDefId: "gone3"}}}),
            col("kids", {format: {className: ENT + "NestedDatalistFormatter", properties: {listId: "no_list"}}})],
        rowActions: [{id: "rowAction_0", className: DL + "FormRowDeleteDataListAction", properties: {label: "Delete", formDefId: "gone4"}}],
        actions: [{id: "action_0", className: DL + "FormRowDeleteDataListAction", properties: {label: "Delete", formDefId: "gone5"}}],
        filters: [filter("dept", {className: ENT + "SelectBoxDataListFilterType", properties: {optionsBinder: {className: "org.joget.apps.form.lib.FormOptionsBinder", properties: {formDefId: "gone6"}}}})]}));
    const m = only(i, "datalist.missingTarget");
    assert.deepStrictEqual(m.map((x) => [x.severity, x.elementId, x.path.join(",")]), [
        ["error", "", ""], ["error", "column_name", "columns,0"], ["error", "column_pic", "columns,1"], ["error", "column_kids", "columns,2"],
        ["error", "rowAction_0", "rowActions,0"], ["error", "action_0", "actions,0"], ["error", "filter_dept", "filters,0"]]);
    assert.match(m[3].message, /list "no_list"/);
});

test("missingTarget skips blank, hash variables, existing targets, unknown classes, and a null lookup", () => {
    const d = list({binder: {className: DL + "FormRowDataListBinder", properties: {formDefId: "#requestParam.f#"}},
        rowActions: [{id: "rowAction_0", className: DL + "FormRowDeleteDataListAction", properties: {formDefId: ""}},
            {id: "rowAction_1", className: DL + "HyperlinkDataListAction", properties: {href: "gone", formDefId: "gone"}},
            {id: "rowAction_2", className: "com.example.Act", properties: {formDefId: "gone"}}]});
    assert.deepStrictEqual(run(d), []);
    assert.deepStrictEqual(run(list({binder: {className: DL + "FormRowDataListBinder", properties: {formDefId: "gone"}}}), null), []);
});

test("occurrence counts items sharing an id across the arrays", () => {
    const i = run(list({filters: [filter("a", null)], actions: [{id: "filter_a", className: "x", properties: {}}]}));
    assert.deepStrictEqual(i.map((x) => x.occurrence), [1]); // the action comes first in walk order
});

test("odd input does not throw or report a crashed rule", () => {
    const i = run({binder: "x", columns: [null, 4, {}, {className: "y", properties: null}], filters: [{type: 3}, null], rowActions: "z", actions: [{}]});
    assert.ok(!i.some((x) => /could not run/.test(x.message)), JSON.stringify(i));
    assert.deepStrictEqual(Engine.check("datalist", null), []);
});

test("a template (card) list keeps its items under column_*/rowAction_* keys: not 'no columns', and the items are checked", () => {
    const card = {id: "applist", binder: {className: "org.joget.apps.datalist.lib.FormRowDataListBinder", properties: {formDefId: "leave"}},
        columns: [], column_title: {id: "column_title", name: "title", label: "Title"}, column_image: {id: "column_image", name: "img"},
        rowAction_card: {className: "org.joget.apps.datalist.lib.HyperlinkDataListAction", properties: {id: "rowAction_card"}}};
    assert.ok(!run(card).some((i) => i.ruleId === "datalist.noColumns"));
    const dup = Object.assign({}, card, {column_image: {id: "column_title", name: "img"}});
    assert.ok(run(dup).some((i) => i.ruleId === "datalist.duplicateColumnId"), "items under column_* keys are seen");
    assert.ok(run({id: "e", binder: card.binder, columns: []}).some((i) => i.ruleId === "datalist.noColumns"));
});
