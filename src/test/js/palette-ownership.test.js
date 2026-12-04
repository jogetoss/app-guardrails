"use strict";
// common.missingPlugin must judge only the places the builder's palette lists; a binder, formatter, filter type, theme,
// permission or process tool is not in a palette and must never be reported as missing
const test = require("node:test");
const assert = require("node:assert");
const dir = "../../main/resources/resources/js/";
const Engine = require(dir + "problems-engine.js");
require(dir + "problems-common-rules.js");

const missing = (builder, data, palette) =>
    Engine.check(builder, data, null, {palette: palette, lookup: null}).filter((i) => i.ruleId === "common.missingPlugin");

test("list: installed binder, formatter, action and filter type are not reported; a missing action is", () => {
    const list = {
        id: "applist", binder: {className: "org.joget.apps.datalist.lib.AdvancedFormRowDataListBinder", properties: {}},
        columns: [{id: "column_1", name: "name", format: {className: "org.joget.apps.datalist.lib.ImageFormatter", properties: {}}}],
        rowActions: [{className: "org.joget.apps.datalist.lib.HyperlinkDataListAction", properties: {id: "rowAction_1"}}],
        actions: [{className: "com.example.GoneAction", properties: {id: "action_1"}}],
        filters: [{id: "filter_1", type: {className: "org.joget.apps.datalist.lib.TextFieldDataListFilterType", properties: {}}}]
    };
    const palette = {"org.joget.apps.datalist.lib.HyperlinkDataListAction": {label: "Hyperlink"}, "org.joget.apps.datalist.model.DataList": {}};
    const found = missing("datalist", list, palette);
    assert.deepStrictEqual(found.map((i) => i.elementId), ["action_1"]);
});

test("list: a template list's items under column_/rowAction_ keys are judged too", () => {
    const list = {id: "t", rowAction_card: [{className: "com.example.GoneAction", properties: {id: "rowAction_card"}}], columns: []};
    assert.strictEqual(missing("datalist", list, {"x.Y": {}}).length, 1);
});

test("UI: a setting with no className (theme, permission) is not reported; a missing menu is", () => {
    const ui = {className: "org.joget.apps.userview.model.Userview", properties: {id: "crm"},
        setting: {properties: {theme: {className: "org.joget.plugin.enterprise.AjaxUniversalTheme", properties: {}},
            permission: {className: "org.joget.apps.userview.lib.LoggedInUserPermission", properties: {}}}},
        categories: [{className: "org.joget.apps.userview.model.UserviewCategory", properties: {id: "c1"}, menus: [
            {className: "org.joget.apps.userview.lib.HtmlPageMenu", properties: {id: "m1"}},
            {className: "com.example.GoneMenu", properties: {id: "m2"}}]}]};
    const found = missing("userview", ui, {"org.joget.apps.userview.lib.HtmlPageMenu": {label: "HTML Page"}});
    assert.deepStrictEqual(found.map((i) => i.elementId), ["m2"]);
});

test("process: tools mapped to plugins are never reported", () => {
    const pkg = {xpdl: {Package: {}}, activityPlugins: {"p::tool1": {className: "org.joget.apps.app.lib.EmailTool", properties: {}}},
        participants: {}, activityForms: {}};
    assert.deepStrictEqual(missing("process", pkg, {"x.Y": {}}), []);
});

test("form: a missing element is still reported", () => {
    const form = {className: "org.joget.apps.form.model.Form", properties: {id: "f"}, elements: [
        {className: "com.example.GoneField", properties: {id: "a"}}]};
    assert.deepStrictEqual(missing("form", form, {"x.Y": {}}).map((i) => i.elementId), ["a"]);
});

test("API Builder: an element whose plugin is gone is reported; installed ones and the root are not", () => {
    const api = {className: "org.joget.api.model.ApiDefinition", properties: {id: "API-1"}, elements: [
        {className: "org.joget.api.lib.FormAPI", properties: {id: "e1"}},
        {className: "com.example.GoneApi", properties: {id: "e2"}}]};
    const found = missing("api", api, {"org.joget.api.lib.FormAPI": {label: "Form"}});
    assert.deepStrictEqual(found.map((i) => i.elementId), ["e2"]);
});
