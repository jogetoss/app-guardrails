"use strict";
const test = require("node:test");
const assert = require("node:assert");
const Engine = require("../../main/resources/resources/js/problems-engine.js");
require("../../main/resources/resources/js/problems-common-rules.js");
require("../../main/resources/resources/js/problems-security-rules.js");

const FORM = "org.joget.apps.form.model.Form";
const SECTION = "org.joget.apps.form.model.Section";
const COLUMN = "org.joget.apps.form.model.Column";
const TEXT = "org.joget.apps.form.lib.TextField";
const PLUG = "com.example.Plug";
const BINDER = "com.example.Binder";

const form = (elements, props) => ({
    className: FORM,
    properties: Object.assign({id: "f1"}, props || {}),
    elements: [{className: SECTION, properties: {id: "section1"},
        elements: [{className: COLUMN, properties: {width: "100%"}, elements: elements}]}]
});
const el = (cls, props) => ({className: cls, properties: props || {}});
const page = (properties, extra) => Object.assign({title: "Page", properties: properties}, extra || {});
const pal = (extra) => Object.assign({
    [FORM]: {label: "Form", propertyOptions: []},
    [SECTION]: {label: "Section", propertyOptions: []},
    [COLUMN]: {label: "Column", propertyOptions: []},
    [TEXT]: {label: "Text Field", propertyOptions: []}
}, extra || {});
// a palette where PLUG has the given pages
const withPages = (pages, extra) => pal(Object.assign({[PLUG]: {label: "Plug", propertyOptions: pages}}, extra || {}));
const run = (data, palette) => Engine.check("form", data, null, {palette: palette, lookup: null});
const req = (data, palette) => run(data, palette).filter((i) => i.ruleId === "common.requiredEmpty");
const miss = (data, palette) => run(data, palette).filter((i) => i.ruleId === "common.missingPlugin");
const names = (issues) => issues.map((i) => (/"([^"]*)" of/.exec(i.message) || [])[1]);
// one plug element with the given properties, checked against the given pages
const one = (pages, props, extra) => req(form([el(PLUG, Object.assign({id: "p1"}, props))]), withPages(pages, extra));
const R = (name, type, more) => Object.assign({name: name, label: name, type: type || "textfield", required: "true"}, more || {});
const F = (name, type, more) => Object.assign({name: name, label: name, type: type || "textfield"}, more || {});

/* ------------------------------------------------------------------ common.missingPlugin */

test("missingPlugin: no palette, or an empty one, gives no issues", () => {
    const d = form([el("com.example.Gone", {id: "g"})]);
    assert.deepStrictEqual(run(d, null), []);
    assert.deepStrictEqual(Engine.check("form", d), []);
    assert.deepStrictEqual(run(d, {}), []);
});

test("missingPlugin: a class not in the palette is an error pointing at the element", () => {
    const issues = miss(form([el(TEXT, {id: "a"}), el("com.example.Gone", {id: "g"})]), pal());
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].severity, "error");
    assert.strictEqual(issues[0].elementId, "g");
    assert.deepStrictEqual(issues[0].path, [0, 0, 1]);
    assert.strictEqual(issues[0].occurrence, 0);
    assert.deepStrictEqual(issues[0].location, ["elements", 0, "elements", 0, "elements", 1]);
    assert.ok(/com\.example\.Gone/.test(issues[0].message) && issues[0].fix);
});

test("missingPlugin: isMissing in the palette counts as missing; installed is clean", () => {
    assert.strictEqual(miss(form([el(PLUG, {id: "p"})]), pal({[PLUG]: {label: "P", isMissing: true}})).length, 1);
    assert.deepStrictEqual(miss(form([el(PLUG, {id: "p"})]), pal({[PLUG]: {label: "P"}})), []);
    assert.deepStrictEqual(miss(form([el(PLUG, {id: "p"})]), pal({[PLUG]: {label: "P", isMissing: false}})), []);
});

test("missingPlugin: class names without a dot are never flagged (API Connector ids, process nodes)", () => {
    const d = {className: "process", properties: {id: "p"}, elements: [el("api_1234", {id: "a"}), el("activity", {id: "b"})]};
    assert.deepStrictEqual(miss(d, pal()), []);
});

test("missingPlugin: core's exclusions and the platform's own model classes are not flagged", () => {
    const d = {className: "org.joget.apps.userview.model.Userview", properties: {id: "uv"},
        setting: el("org.joget.apps.userview.model.UserviewSetting", {}),
        categories: [{className: "org.joget.apps.userview.model.UserviewCategory", properties: {id: "c"},
            menus: [el("org.joget.apps.userview.model.UserviewPage", {id: "m0"}),
                el("org.joget.plugin.enterprise.BuilderThemeAbc", {id: "m1"}),
                el("org.joget.apps.datalist.model.Something", {id: "m2"}),
                el("org.joget.apps.userview.model.UserviewLayout", {id: "m3"})]}]};
    assert.deepStrictEqual(miss(d, {x: {}}), []);
    assert.deepStrictEqual(miss(form([el("org.joget.apps.form.model.Column", {})]), {x: {}}), []);
});

test("missingPlugin: the root and nested plugins (binders, themes) are not flagged", () => {
    const d = form([el(TEXT, {id: "a", validator: el("com.example.Validator", {})})],
        {loadBinder: el("com.example.Load", {}), storeBinder: el("com.example.Store", {})});
    d.className = "com.example.RootThing";
    assert.deepStrictEqual(miss(d, pal()), []);
});

test("missingPlugin: elements outside an elements tree get path [] and their location", () => {
    const d = {className: "org.joget.apps.userview.model.Userview", properties: {id: "uv"},
        categories: [{className: "org.joget.apps.userview.model.UserviewCategory", properties: {id: "c"},
            menus: [el("com.example.Menu", {id: "m1"})]}]};
    const issues = miss(d, {x: {}});
    assert.strictEqual(issues.length, 1);
    assert.deepStrictEqual(issues[0].path, []);
    assert.strictEqual(issues[0].elementId, "m1");
    assert.deepStrictEqual(issues[0].location, ["categories", 0, "menus", 0]);
});

test("missingPlugin: two elements sharing an id are told apart by occurrence", () => {
    const issues = miss(form([el("com.example.Gone", {id: "x"}), el("com.example.Gone", {id: "x"})]), pal());
    assert.deepStrictEqual(issues.map((i) => i.occurrence), [0, 1]);
});

/* ------------------------------------------------------------------ common.requiredEmpty: basics */

test("requiredEmpty: no palette gives no issues; an empty required setting is a warning", () => {
    const pages = [page([R("url")])];
    assert.deepStrictEqual(req(form([el(PLUG, {id: "p1"})]), null), []);
    const issues = one(pages, {url: ""});
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].severity, "warning");
    assert.strictEqual(issues[0].elementId, "p1");
    assert.deepStrictEqual(issues[0].path, [0, 0, 0]);
    assert.ok(/url/.test(issues[0].message) && /url/.test(issues[0].fix));
    assert.deepStrictEqual(one(pages, {url: "http://x"}), []);
    assert.strictEqual(one(pages, {}).length, 1); // never set
});

test("requiredEmpty: required is the string true in any case; a non-string required is skipped", () => {
    assert.strictEqual(one([page([F("a", "textfield", {required: "TRUE"})])], {}).length, 1);
    assert.deepStrictEqual(one([page([F("a", "textfield", {required: "false"})])], {}), []);
    assert.deepStrictEqual(one([page([F("a", "textfield", {required: true})])], {}), []);
    // even when a conditional required matches: the editor throws on required.toLowerCase()
    assert.deepStrictEqual(one([page([F("k"), F("a", "textfield", {required: true, required_validation_control_field: "k",
        required_validation_control_value: "y", required_validation_control_use_regex: "false"})])], {k: "y"}), []);
    assert.deepStrictEqual(one([page([F("a")])], {}), []);
});

test("requiredEmpty: the empty password sentinel %%%%%%%% is empty; a wrapped password is not", () => {
    const pages = [page([R("pw", "password")])];
    assert.strictEqual(one(pages, {pw: "%%%%%%%%"}).length, 1);
    assert.deepStrictEqual(one(pages, {pw: "%%%%secret%%%%"}), []);
    assert.deepStrictEqual(one(pages, {pw: "%%%%****SECURE_VALUE****-abc%%%%"}), []);
});

test("requiredEmpty: spaces only are empty for trimmed types, not for the code editor", () => {
    assert.strictEqual(one([page([R("a", "textfield")])], {a: "   "}).length, 1);
    assert.strictEqual(one([page([R("a", "textarea")])], {a: " \n "}).length, 1);
    assert.deepStrictEqual(one([page([R("a", "codeeditor")])], {a: "  "}), []);
    assert.strictEqual(one([page([R("a", "codeeditor")])], {a: ""}).length, 1);
});

test("requiredEmpty: an empty array is empty (grid, repeater, elementmultiselect)", () => {
    assert.strictEqual(one([page([R("g", "grid")])], {g: []}).length, 1);
    assert.deepStrictEqual(one([page([R("g", "grid")])], {g: [{a: "1"}]}), []);
    assert.strictEqual(one([page([R("r", "repeater")])], {r: []}).length, 1);
    assert.strictEqual(one([page([R("m", "elementmultiselect")])], {m: [{className: "", properties: {}}]}).length, 1);
    assert.deepStrictEqual(one([page([R("m", "elementmultiselect")])], {m: [{className: "a.B", properties: {}}]}), []);
});

test("requiredEmpty: header, hidden and types that do not validate their own value are skipped; readonly is checked", () => {
    ["header", "hidden", "gridcombine", "gridfixedrow", "cssstyle", "colorscheme", "imageradio", "iconbuttons", "custom", "pluginmadetype"]
        .forEach((t) => assert.deepStrictEqual(one([page([R("a", t)])], {}), [], t));
    assert.strictEqual(one([page([R("a", "readonly")])], {}).length, 1);
    assert.strictEqual(one([page([R("a", "label")])], {}).length, 1);
});

test("requiredEmpty: settings without a name or a type are skipped", () => {
    assert.deepStrictEqual(one([page([{label: "x", type: "textfield", required: "true"}, {name: "b", required: "true"}])], {}), []);
});

/* ------------------------------------------------------------------ defaults */

test("requiredEmpty: a default does not excuse a top-level element (the builder passes no defaults)", () => {
    const pages = [page([R("a")])];
    assert.strictEqual(one(pages, {}, {[PLUG]: {label: "Plug", propertyOptions: pages, properties: {a: "x"}}}).length, 1);
});

const nested = (binderProps, holderDef, binderPalette, plugProps) => {
    const d = form([el(PLUG, Object.assign({id: "p1", binder: el(BINDER, binderProps)}, plugProps || {}))]);
    const palette = pal({
        [PLUG]: {label: "Plug", propertyOptions: [page([holderDef || F("binder", "elementselect")])]},
        [BINDER]: Object.assign({label: "My Binder"}, binderPalette)
    });
    return req(d, palette);
};

test("requiredEmpty: a nested plugin is checked and points at its element", () => {
    const issues = nested({}, null, {propertyOptions: [page([R("table")])]});
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].elementId, "p1");
    assert.deepStrictEqual(issues[0].path, [0, 0, 0]);
    assert.deepStrictEqual(issues[0].location, ["elements", 0, "elements", 0, "elements", 0, "properties", "binder"]);
    assert.ok(/My Binder/.test(issues[0].message));
    assert.deepStrictEqual(nested({table: "t"}, null, {propertyOptions: [page([R("table")])]}), []);
});

test("requiredEmpty: a nested plugin's default excuses it; a default of empty text does not", () => {
    assert.deepStrictEqual(nested({}, null, {propertyOptions: [page([R("table")])], properties: {table: "t"}}), []);
    assert.strictEqual(nested({}, null, {propertyOptions: [page([R("table")])], properties: {table: ""}}).length, 1);
});

test("requiredEmpty: a nested plugin is not checked when its holder is hidden, unknown or not an element select", () => {
    const opts = {propertyOptions: [page([R("table")])]};
    // holder hidden by its control
    const hidden = nested({}, F("binder", "elementselect", {control_field: "mode", control_value: "db"}), opts, {mode: "api"});
    assert.deepStrictEqual(hidden, []);
    // ... and shown when the control matches (mode is not declared on the plug: unknown, so add it)
    const d = form([el(PLUG, {id: "p1", mode: "db", binder: el(BINDER, {})})]);
    const palette = pal({[PLUG]: {label: "Plug", propertyOptions: [page([F("mode", "radio"),
        F("binder", "elementselect", {control_field: "mode", control_value: "db"})])]}, [BINDER]: Object.assign({label: "B"}, opts)});
    assert.strictEqual(req(d, palette).length, 1);
    d.elements[0].elements[0].elements[0].properties.mode = "api";
    assert.deepStrictEqual(req(d, palette), []);
    // holder is not declared, or is a grid
    assert.deepStrictEqual(nested({}, F("other", "elementselect"), opts), []);
    assert.deepStrictEqual(nested({}, F("binder", "grid"), opts), []);
    // parent not in the palette
    assert.deepStrictEqual(req(form([el("com.example.NotThere", {id: "n", binder: el(BINDER, {})})]), pal({[BINDER]: opts})), []);
});

test("requiredEmpty: a plugin nested two deep is checked only while every holder above it is shown", () => {
    const SUB = "com.example.Sub";
    const palette = pal({
        [PLUG]: {label: "Plug", propertyOptions: [page([F("mode", "radio"),
            F("binder", "elementselect", {control_field: "mode", control_value: "db"})])]},
        [BINDER]: {label: "B", propertyOptions: [page([F("sub", "elementselect")])]},
        [SUB]: {label: "S", propertyOptions: [page([R("x")])]}
    });
    const d = (mode) => form([el(PLUG, {id: "p1", mode: mode, binder: el(BINDER, {sub: el(SUB, {})})})]);
    const issues = req(d("db"), palette);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].elementId, "p1");
    assert.deepStrictEqual(req(d("api"), palette), []);
});

/* ------------------------------------------------------------------ elementselect */

test("requiredEmpty: elementselect is empty when className is empty or missing", () => {
    const pages = [page([R("b", "elementselect")])];
    assert.strictEqual(one(pages, {b: {className: "", properties: {}}}).length, 1);
    assert.strictEqual(one(pages, {b: {properties: {}}}).length, 1);
    assert.strictEqual(one(pages, {}).length, 1);
    assert.deepStrictEqual(one(pages, {b: {className: "a.B", properties: {}}}), []);
});

test("requiredEmpty: elementselect ignores the conditional required", () => {
    const pages = [page([F("t", "textfield"), F("b", "elementselect", {required_validation_control_field: "t",
        required_validation_control_value: "x", required_validation_control_use_regex: "false"})])];
    assert.deepStrictEqual(one(pages, {t: "x", b: {className: ""}}), []);
});

test("requiredEmpty: a nested elementselect default excuses it only when its className is not empty", () => {
    const inner = {propertyOptions: [page([R("sub", "elementselect")])]};
    assert.deepStrictEqual(nested({}, null, Object.assign({properties: {sub: {className: "a.B"}}}, inner)), []);
    assert.strictEqual(nested({}, null, Object.assign({properties: {sub: {className: ""}}}, inner)).length, 1);
});

/* ------------------------------------------------------------------ selectbox */

test("requiredEmpty: an empty selectbox with fixed options and no empty choice shows its first option, so is not empty", () => {
    const opts = [{value: "a", label: "A"}, {value: "b", label: "B"}];
    assert.deepStrictEqual(one([page([R("s", "selectbox", {options: opts})])], {s: ""}), []);
    assert.strictEqual(one([page([R("s", "selectbox", {options: [{value: "", label: ""}].concat(opts)})])], {s: ""}).length, 1);
    assert.strictEqual(one([page([R("s", "selectbox", {options_ajax: "/x"})])], {s: ""}).length, 1);
});

/* ------------------------------------------------------------------ control_field / control_value */

const shownWhen = (control, props, more) => one([page([F("mode", "radio"), F("extra", "checkbox"), F("el", "elementselect"),
    R("target", "textfield", Object.assign({control_field: "mode", control_value: "db"}, control))])].concat(more || []), props);

test("requiredEmpty: a setting is checked only while its control matches", () => {
    assert.strictEqual(shownWhen({}, {mode: "db"}).length, 1);
    assert.deepStrictEqual(shownWhen({}, {mode: "api"}), []);
    assert.deepStrictEqual(shownWhen({}, {}), []);
    // control_value without control_field, or control_field without control_value: always shown
    assert.strictEqual(shownWhen({control_field: undefined}, {mode: "api"}).length, 1);
    assert.strictEqual(shownWhen({control_value: undefined}, {mode: "api"}).length, 1);
});

test("requiredEmpty: with one control field only the first ; part of control_value counts", () => {
    assert.strictEqual(shownWhen({control_value: "db;api"}, {mode: "db"}).length, 1);
    assert.deepStrictEqual(shownWhen({control_value: "db;api"}, {mode: "api"}), []);
});

test("requiredEmpty: several control fields pair with values by position and must all match", () => {
    const c = {control_field: "mode;extra", control_value: "db;yes"};
    assert.strictEqual(shownWhen(c, {mode: "db", extra: "yes"}).length, 1);
    assert.deepStrictEqual(shownWhen(c, {mode: "db", extra: "no"}), []);
    assert.deepStrictEqual(shownWhen(c, {mode: "api", extra: "yes"}), []);
});

test("requiredEmpty: a ; value (checkboxes) matches when any part matches", () => {
    const c = {control_field: "extra", control_value: "b"};
    assert.strictEqual(shownWhen(c, {extra: "a;b"}).length, 1);
    assert.deepStrictEqual(shownWhen(c, {extra: "a;c"}), []);
});

test("requiredEmpty: an elementselect control matches on its className", () => {
    const c = {control_field: "el", control_value: "x.Y"};
    assert.strictEqual(shownWhen(c, {el: {className: "x.Y", properties: {}}}).length, 1);
    assert.deepStrictEqual(shownWhen(c, {el: {className: "x.Z", properties: {}}}), []);
});

test("requiredEmpty: control_use_regex matches the whole value", () => {
    const c = {control_value: "db|sql", control_use_regex: "true"};
    assert.strictEqual(shownWhen(c, {mode: "sql"}).length, 1);
    assert.deepStrictEqual(shownWhen(c, {mode: "nosql"}), []);           // exec finds "sql" but not the whole value
    assert.deepStrictEqual(shownWhen({control_value: "db|sql"}, {mode: "sql"}), []); // not a regex without the flag
    assert.strictEqual(shownWhen({control_value: "^$", control_use_regex: "TRUE"}, {}).length, 1);
});

test("requiredEmpty: an invalid regex, or a control field that is not declared, is skipped", () => {
    assert.deepStrictEqual(shownWhen({control_value: "(", control_use_regex: "true"}, {mode: "("}), []);
    assert.deepStrictEqual(shownWhen({control_field: "nowhere", control_value: ""}, {}), []);
});

test("requiredEmpty: a hidden control field never matches (chains)", () => {
    const pages = [page([F("a"), F("b", "textfield", {control_field: "a", control_value: "on"}),
        R("c", "textfield", {control_field: "b", control_value: "go"})])];
    assert.strictEqual(one(pages, {a: "on", b: "go"}).length, 1);
    assert.deepStrictEqual(one(pages, {a: "off", b: "go"}), []);
    // a hidden field is left out of a several-field match, so it reads as ""
    const multi = [page([F("a"), F("b", "textfield", {control_field: "a", control_value: "on"}),
        R("c", "textfield", {control_field: "a;b", control_value: "off;"})])];
    assert.strictEqual(one(multi, {a: "off", b: "go"}).length, 1);
});

test("requiredEmpty: a loop of control fields is skipped", () => {
    const pages = [page([F("a", "textfield", {control_field: "b", control_value: "1"}), F("b", "textfield", {control_field: "a", control_value: "1"}),
        R("c", "textfield", {control_field: "a", control_value: "1"})])];
    assert.deepStrictEqual(one(pages, {a: "1", b: "1"}), []);
});

test("requiredEmpty: a selectbox control with no matching fixed option reads as its first option", () => {
    const pages = [page([F("s", "selectbox", {options: [{value: "db"}, {value: "api"}]}),
        R("t", "textfield", {control_field: "s", control_value: "db"})])];
    assert.strictEqual(one(pages, {s: ""}).length, 1);
    assert.deepStrictEqual(one(pages, {s: "api"}), []);
    const ajax = [page([F("s", "selectbox", {options_ajax: "/x"}), R("t", "textfield", {control_field: "s", control_value: "db"})])];
    assert.deepStrictEqual(one(ajax, {s: ""}), []); // unknown: options come from the server
    assert.strictEqual(one(ajax, {s: "db"}).length, 1);
    const ajaxEmpty = [page([F("s", "selectbox", {options_ajax: "/x"}), R("t", "textfield", {control_field: "s", control_value: ""})])];
    assert.deepStrictEqual(one(ajaxEmpty, {s: ""}), []); // could be the first option from the server: skipped
});

test("requiredEmpty: a checkbox or radio control only holds values among its fixed options", () => {
    const pages = [page([F("c", "checkbox", {options: [{value: "a"}, {value: "b"}]}),
        R("t", "textfield", {control_field: "c", control_value: "z"})])];
    assert.deepStrictEqual(one(pages, {c: "a;z"}), []);
    const radio = [page([F("r", "radio", {options: [{value: "a"}]}), R("t", "textfield", {control_field: "r", control_value: ""})])];
    assert.strictEqual(one(radio, {r: "gone"}).length, 1); // no radio checked reads as ""
});

/* ------------------------------------------------------------------ pages */

test("requiredEmpty: a page with its own control_field is checked only while it matches", () => {
    const pages = [page([F("mode", "radio")]), page([R("url")], {control_field: "mode", control_value: "api"})];
    assert.strictEqual(one(pages, {mode: "api"}).length, 1);
    assert.deepStrictEqual(one(pages, {mode: "db"}), []);
});

test("requiredEmpty: a control field on a hidden page is skipped", () => {
    const pages = [page([F("mode", "radio")]), page([F("sub")], {control_field: "mode", control_value: "x"}),
        page([R("url", "textfield", {control_field: "sub", control_value: ""})])];
    assert.deepStrictEqual(one(pages, {mode: "y"}), []);
    assert.strictEqual(one(pages, {mode: "x"}).length, 1); // page shown, sub "" matches
});

/* ------------------------------------------------------------------ control field on the parent editor */

test("requiredEmpty: a nested plugin's control field may live on the element the editor was opened for", () => {
    const binder = {propertyOptions: [page([R("table", "textfield", {control_field: "mode", control_value: "db"})])]};
    const holder = F("binder", "elementselect");
    const d = (mode, own) => form([el(PLUG, {id: "p1", mode: mode, binder: el(BINDER, own || {})})]);
    const palette = pal({[PLUG]: {label: "Plug", propertyOptions: [page([F("mode", "radio"), holder])]}, [BINDER]: Object.assign({label: "B"}, binder)});
    assert.strictEqual(req(d("db"), palette).length, 1);
    assert.deepStrictEqual(req(d("api"), palette), []);
    // the plugin's own setting of the same name wins
    const own = pal({[PLUG]: {label: "Plug", propertyOptions: [page([F("mode", "radio"), holder])]},
        [BINDER]: {label: "B", propertyOptions: [page([F("mode"), R("table", "textfield", {control_field: "mode", control_value: "db"})])]}});
    assert.deepStrictEqual(req(d("db", {mode: "api"}), own), []);
    assert.strictEqual(req(d("api", {mode: "db"}), own).length, 1);
});

test("requiredEmpty: a several-field control of a nested plugin looks only at its own settings", () => {
    const binder = {propertyOptions: [page([F("x"), R("table", "textfield", {control_field: "mode;x", control_value: "db;1"})])]};
    const palette = pal({[PLUG]: {label: "Plug", propertyOptions: [page([F("mode", "radio"), F("binder", "elementselect")])]},
        [BINDER]: Object.assign({label: "B"}, binder)});
    assert.deepStrictEqual(req(form([el(PLUG, {id: "p1", mode: "db", binder: el(BINDER, {x: "1"})})]), palette), []);
});

/* ------------------------------------------------------------------ conditional required */

const condPages = (more) => [page([F("auth", "radio"), F("hide", "textfield"),
    F("user", "textfield", Object.assign({required_validation_control_field: "auth", required_validation_control_value: "basic",
        required_validation_control_use_regex: "false"}, more))])];

test("requiredEmpty: required_validation_control_* makes a setting required only when it matches", () => {
    assert.strictEqual(one(condPages(), {auth: "basic"}).length, 1);
    assert.deepStrictEqual(one(condPages(), {auth: "none"}), []);
    assert.deepStrictEqual(one(condPages(), {auth: "basic", user: "bob"}), []);
});

test("requiredEmpty: the conditional required supports regex and several fields", () => {
    assert.strictEqual(one(condPages({required_validation_control_value: "basic|digest", required_validation_control_use_regex: "true"}), {auth: "digest"}).length, 1);
    assert.deepStrictEqual(one(condPages({required_validation_control_value: "basic|digest", required_validation_control_use_regex: "true"}), {auth: "none"}), []);
    const multi = {required_validation_control_field: "auth;hide", required_validation_control_value: "basic;y"};
    assert.strictEqual(one(condPages(multi), {auth: "basic", hide: "y"}).length, 1);
    assert.deepStrictEqual(one(condPages(multi), {auth: "basic", hide: "n"}), []);
});

test("requiredEmpty: without required_validation_control_use_regex the editor throws, so the setting is skipped", () => {
    assert.deepStrictEqual(one(condPages({required_validation_control_use_regex: undefined}), {auth: "basic"}), []);
});

test("requiredEmpty: the conditional required reads saved values, without defaults, and hidden settings as empty", () => {
    // nested, so defaults exist: auth's default "basic" must not make user required
    const binder = {propertyOptions: condPages(), properties: {auth: "basic"}};
    const palette = pal({[PLUG]: {label: "Plug", propertyOptions: [page([F("binder", "elementselect")])]}, [BINDER]: Object.assign({label: "B"}, binder)});
    assert.deepStrictEqual(req(form([el(PLUG, {id: "p1", binder: el(BINDER, {})})]), palette), []);
    assert.strictEqual(req(form([el(PLUG, {id: "p1", binder: el(BINDER, {auth: "basic"})})]), palette).length, 1);
    // a hidden control field reads as ""
    const pages = [page([F("on"), F("auth", "textfield", {control_field: "on", control_value: "y"}),
        F("user", "textfield", {required_validation_control_field: "auth", required_validation_control_value: "",
            required_validation_control_use_regex: "false"})])];
    assert.strictEqual(one(pages, {on: "n", auth: "basic"}).length, 1);
    assert.deepStrictEqual(one(pages, {on: "y", auth: "basic"}), []);
});

/* ------------------------------------------------------------------ scope */

test("requiredEmpty: the root definition is checked; missing plugins and dotless classes are not", () => {
    const d = form([el(PLUG, {id: "p1"}), el("plain", {id: "q"})]);
    const palette = pal({[FORM]: {label: "Form", propertyOptions: [page([R("tableName")])]},
        [PLUG]: {label: "Plug", isMissing: true, propertyOptions: [page([R("a")])]},
        plain: {label: "Plain", propertyOptions: [page([R("a")])]}});
    const issues = req(d, palette);
    assert.deepStrictEqual(issues.map((i) => [i.elementId, i.path]), [["f1", []]]);
});

test("requiredEmpty: each empty required setting is its own issue, in page order", () => {
    assert.deepStrictEqual(names(one([page([R("a"), R("b")]), page([R("c")])], {b: "x"})), ["a", "c"]);
});

test("odd input does not throw", () => {
    const palette = withPages([null, 5, {properties: null}, page([null, 7, {name: "x", type: 5, required: "true"}])]);
    assert.doesNotThrow(() => run({elements: [null, 5, {className: PLUG, properties: null}, {className: PLUG, properties: {id: "a"}}]}, palette));
    assert.deepStrictEqual(run({elements: [{className: PLUG, properties: {id: "a"}}]}, palette).filter((i) => i.severity === "info"), []);
    assert.deepStrictEqual(run(form([el(PLUG, {})]), {[PLUG]: {propertyOptions: "not an array"}}).filter((i) => i.severity === "info"), []);
});

test("AI Agent Builder: the tools, prompts and model of a real definition are found, and issues point at them", () => {
    const data = {properties: {id: "AI-1"}, agent: {llm: {className: "org.joget.ai.agent.lib.OpenAiLlm", properties: {id: "llm1", apiKey: "ghp_abcdefghijklmnopqrstuvwxyz0123456789"}}},
        tasks: [{properties: {id: "t1", label: "First"}, prompt: [{className: "org.joget.ai.agent.lib.TextPrompt", properties: {id: "p1"}}],
            tool: [{className: "org.joget.ai.agent.lib.FormTool", properties: {id: "tool1", token: "ghp_abcdefghijklmnopqrstuvwxyz0123456789"}}], enhancer: []}]};
    const found = Engine.check("agent", data, null, {palette: null, lookup: null}).filter((i) => i.ruleId === "security.hardcodedSecret");
    assert.deepStrictEqual(found.map((i) => i.elementId).sort(), ["llm1", "tool1"]);
});

test("Report Builder: the rules read the elements in the parts of the page and point at them", () => {
    const T = "org.joget.rbuilder.lib.";
    const data = {properties: {id: "r1"}, header: {elements: []}, footer: {elements: []},
        body: {elements: [{className: T + "MapReportElement", properties: {id: "m1", apikey: "ghp_abcdefghijklmnopqrstuvwxyz0123456789"}}]}};
    const found = Engine.check("report", data, null, {palette: null, lookup: null}).filter((i) => i.ruleId === "security.hardcodedSecret");
    assert.strictEqual(found.length, 1);
    assert.strictEqual(found[0].elementId, "m1");
});

test("an element with a generated id is named by its custom id or label", () => {
    const Engine = require("../../main/resources/resources/js/problems-engine.js");
    const id = "5f1c2d3e-1111-4222-8333-944455556666";
    assert.strictEqual(Engine.displayName({properties: {id, customId: "approve", label: "Approve"}}), "approve");
    assert.strictEqual(Engine.displayName({properties: {id, label: "<b>Approve</b> *"}}), "Approve");
    assert.strictEqual(Engine.displayName({properties: {id: "name"}}), "name");
    assert.strictEqual(Engine.displayName({properties: {id}}), id);
    const issues = [{elementId: id}, {elementId: "plain"}];
    Engine.nameIssues({categories: [{properties: {id: "category-" + id, label: "Main"}, menus: [{properties: {id, label: "Orders"}}]}]}, issues);
    assert.strictEqual(issues[0].elementName, "Orders");
    assert.strictEqual(issues[1].elementName, undefined);
});
