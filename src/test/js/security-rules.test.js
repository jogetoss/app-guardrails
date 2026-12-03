"use strict";
const test = require("node:test");
const assert = require("node:assert");
const Engine = require("../../main/resources/resources/js/problems-engine.js");
require("../../main/resources/resources/js/problems-security-rules.js");

const SEC = (id) => "security." + id;
const forRule = (issues, id) => issues.filter((i) => i.ruleId === SEC(id));
const plugin = (cls, props) => ({className: cls, properties: props || {}});
const field = (id, props, cls) => ({className: cls || "org.joget.apps.form.lib.TextField", properties: Object.assign({id: id, label: id}, props || {})});
const form = (elements, props) => ({
    className: "org.joget.apps.form.model.Form",
    properties: Object.assign({id: "f1", tableName: "f1"}, props || {}),
    elements: [{className: "org.joget.apps.form.model.Section", properties: {id: "section1"},
        elements: [{className: "org.joget.apps.form.model.Column", properties: {width: "100%"}, elements: elements}]}]
});
const html = (id, value) => field(id, {value: value}, "org.joget.apps.form.lib.CustomHTML");
const process = (tool) => ({activityPlugins: {"p1::act1": tool}, xpdl: {Package: {"-Id": "app"}}});
const list = (binder, extra) => Object.assign({id: "l1", name: "L", binder: binder, columns: [], filters: []}, extra || {});
const run = (data, builder) => Engine.check(builder || "form", data);
const texts = (issues) => issues.map((i) => i.message + " " + (i.fix || "")).join("\n");

// ---- 1 hardcoded secrets -------------------------------------------------------------------------------------------

const AWS = "AKIAIOSFODNN7EXAMPLQ";
const GH = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig";
const SLACK = "xoxb-123456789012-abcdefABCDEF";
const PASS = "S3cr3tPa55";
const APIKEY = "sk9f8d7s6a5Q1w2e3r4t";

test("1 hardcoded secret: each known key format is found, masked, on the owning element", () => {
    [AWS, GH, JWT, SLACK].forEach((secret) => {
        const issues = forRule(run(form([field("t1", {defaultValue: "key " + secret})])), "hardcodedSecret");
        assert.strictEqual(issues.length, 1, secret);
        assert.strictEqual(issues[0].severity, "error");
        assert.strictEqual(issues[0].elementId, "t1");
        assert.deepStrictEqual(issues[0].path, [0, 0, 0]);
        assert.strictEqual(issues[0].property, "defaultValue");
        assert.ok(!texts(issues).includes(secret), "secret leaked: " + secret);
        assert.ok(!texts(issues).includes(secret.substring(4, 12)), "secret part leaked: " + secret);
    });
});

test("1 hardcoded secret: password and API key assignments, in a JSON tool payload and BeanShell", () => {
    const tool = plugin("org.joget.apps.app.lib.JsonTool", {jsonUrl: "https://x.example/api", customPayload: "{\"api_key\": \"" + APIKEY + "\"}"});
    let issues = forRule(run(process(tool), "process"), "hardcodedSecret");
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].elementId, "act1");
    assert.deepStrictEqual(issues[0].path, ["activityPlugins", "p1::act1"]);
    assert.strictEqual(issues[0].processId, "p1");
    assert.ok(!texts(issues).includes(APIKEY));
    const bsh = plugin("org.joget.apps.app.lib.BeanShellTool", {script: "String password = \"" + PASS + "\";\nconnect(password);"});
    issues = forRule(run(process(bsh), "process"), "hardcodedSecret");
    assert.strictEqual(issues.length, 1);
    assert.ok(/literal password/.test(issues[0].message));
    assert.ok(!texts(issues).includes(PASS));
});

test("1 hardcoded secret: a key in browser JavaScript says so; a header row with a literal credential", () => {
    let issues = forRule(run(form([html("h1", "<script>var cfg = {api_key: '" + APIKEY + "'};</script>")])), "hardcodedSecret");
    assert.strictEqual(issues.length, 1);
    assert.ok(/browser/.test(issues[0].message));
    assert.ok(!texts(issues).includes(APIKEY));
    const tool = plugin("org.joget.apps.app.lib.JsonTool", {requestHeaders: [{name: "Authorization", value: "Bearer " + APIKEY}]});
    issues = forRule(run(process(tool), "process"), "hardcodedSecret");
    assert.strictEqual(issues.length, 1);
    assert.ok(/Authorization/.test(issues[0].message));
    assert.ok(!texts(issues).includes(APIKEY));
});

test("1 hardcoded secret: hash variables, placeholders, protected passwords and code are not flagged", () => {
    const clean = [
        "password = \"#envVariable.dbPassword#\"",
        "api_key=#sysVariable.KEY#",
        "password: '********'",
        "password = \"changeme\"",
        "%%%%" + "abcDEF123456encrypted" + "%%%%",
        "%%%%****SECURE_VALUE****-1%%%%",
        "please enter your password",
        "AKIA123"
    ];
    clean.forEach((v) => assert.deepStrictEqual(forRule(run(form([field("t1", {defaultValue: v})])), "hardcodedSecret"), [], v));
    // in JavaScript, an unquoted value is code, not a credential
    assert.deepStrictEqual(forRule(run(form([html("h1", "<script>var c = {api_key: document.getElementById('k').value};</script>")])), "hardcodedSecret"), []);
    // header rows whose value is a reference
    const tool = plugin("org.joget.apps.app.lib.JsonTool", {requestHeaders: [{name: "Authorization", value: "Bearer #sysVariable.TOKEN#"}, {name: "Accept", value: "application/json"}]});
    assert.deepStrictEqual(forRule(run(process(tool), "process"), "hardcodedSecret"), []);
    // an encrypted value in a credential header row
    const enc = plugin("org.joget.apps.app.lib.JsonTool", {requestHeaders: [{name: "Authorization", value: "%%%%" + "abcDEF123456encrypted" + "%%%%"}]});
    assert.deepStrictEqual(forRule(run(process(enc), "process"), "hardcodedSecret"), []);
    // a JDBC password property as the builder holds it after save
    const binder = plugin("org.joget.plugin.enterprise.JdbcLoadBinder", {jdbcPassword: "%%%%****SECURE_VALUE****-0%%%%", sql: "select 1"});
    assert.deepStrictEqual(forRule(run(form([], {loadBinder: binder})), "hardcodedSecret"), []);
});

// ---- 2 hash variables in SQL ---------------------------------------------------------------------------------------

test("2 SQL: requestParam inside quotes without ?sql is a warning on the field (newer builds escape it, older do not)", () => {
    const ob = plugin("org.joget.plugin.enterprise.JdbcOptionsBinder", {sql: "SELECT id, name FROM t WHERE c = '#requestParam.c#'"});
    const issues = forRule(run(form([field("sel", {optionsBinder: ob}, "org.joget.apps.form.lib.SelectBox")])), "sqlHashVariable");
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].severity, "warning");
    assert.ok(/inside quotes/.test(issues[0].message));
    assert.strictEqual(issues[0].elementId, "sel");
    assert.ok(issues[0].fix.includes("#requestParam.c?sql#"));
});

test("2 SQL: quoted form data is an info; DatabaseUpdateTool query, FormRow extraCondition and JdbcStoreBinder insert_sql", () => {
    let issues = forRule(run(process(plugin("org.joget.apps.app.lib.DatabaseUpdateTool", {query: "UPDATE t SET s='x' WHERE id='#form.t.id#'"})), "process"), "sqlHashVariable");
    assert.deepStrictEqual(issues.map((i) => i.severity), ["info"]);
    issues = forRule(run(list(plugin("org.joget.apps.datalist.lib.FormRowDataListBinder", {formDefId: "f", extraCondition: "c_owner = '#requestParam.o#'"})), "datalist"), "sqlHashVariable");
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].elementId, "");
    issues = forRule(run(form([], {storeBinder: plugin("org.joget.plugin.enterprise.JdbcStoreBinder", {insert_sql: "INSERT INTO t VALUES ('#form.x.y#')"})})), "sqlHashVariable");
    assert.strictEqual(issues.length, 1);
});

test("2 SQL: the same hash variable twice in one property is one issue", () => {
    const ob = plugin("org.joget.plugin.enterprise.JdbcOptionsBinder", {sql: "SELECT id FROM t WHERE a = '#requestParam.a#' OR b = '#requestParam.a#'"});
    assert.strictEqual(forRule(run(form([field("sel", {optionsBinder: ob})])), "sqlHashVariable").length, 1);
});

test("2 SQL: ?sql outside quotes is still flagged", () => {
    const ob = plugin("org.joget.plugin.enterprise.JdbcOptionsBinder", {sql: "SELECT id FROM t WHERE s = 'open' AND id = #requestParam.id?sql#"});
    const issues = forRule(run(form([field("sel", {optionsBinder: ob})])), "sqlHashVariable");
    assert.strictEqual(issues.length, 1);
    assert.ok(/outside quotes/.test(issues[0].message));
});

test("2 SQL: clean cases", () => {
    const clean = [
        "SELECT id FROM t WHERE c = '#requestParam.c?sql#'",
        "SELECT id FROM t WHERE c = 'it''s' AND d = '#form.x.y?html;sql#'",
        "SELECT id FROM t WHERE app = '#appDef.appId#' AND y = '#date.yyyy#' AND e = '#envVariable.x#'",
        "SELECT id FROM t WHERE c = ?",
        "SELECT id FROM t WHERE #beanshell.permissionCondition#", // the developer's own script returns SQL
        "SELECT id FROM t WHERE c = '#requestParam.c?noescape#'" // security.noescape reports this one
    ];
    clean.forEach((sql) => {
        const ob = plugin("org.joget.plugin.enterprise.JdbcOptionsBinder", {sql: sql});
        assert.deepStrictEqual(forRule(run(form([field("sel", {optionsBinder: ob})])), "sqlHashVariable"), [], sql);
    });
    // a "query" property that is not SQL, and hash variables in non-SQL properties
    assert.deepStrictEqual(forRule(run(process(plugin("org.example.SearchTool", {query: "#requestParam.q#"})), "process"), "sqlHashVariable"), []);
    assert.deepStrictEqual(forRule(run(form([field("t", {defaultValue: "#requestParam.q#"})])), "sqlHashVariable"), []);
});

// ---- 3 hash variables in HTML email and browser code ---------------------------------------------------------------

test("3 HTML: an HTML email message with #form# but no ?html", () => {
    const tool = plugin("org.joget.apps.app.lib.EmailTool", {isHtml: "true", subject: "Hi #form.t.name#", message: "<p>Dear #form.t.name#</p>"});
    const issues = forRule(run(process(tool), "process"), "htmlHashVariable");
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].property, "message");
    assert.ok(issues[0].fix.includes("#form.t.name?html#"));
});

test("3 HTML: plain-text email, ?html, and constant values are clean", () => {
    assert.deepStrictEqual(forRule(run(process(plugin("org.joget.apps.app.lib.EmailTool", {isHtml: "false", message: "Dear #form.t.name#"})), "process"), "htmlHashVariable"), []);
    assert.deepStrictEqual(forRule(run(process(plugin("org.joget.apps.app.lib.EmailTool", {isHtml: "true", message: "Dear #form.t.name?html# from #envVariable.org#"})), "process"), "htmlHashVariable"), []);
});

test("3 browser code: requestParam unescaped in a script is an error, saved data a warning", () => {
    let issues = forRule(run(form([html("h1", "<div>x</div><script>var id = '#requestParam.id#';</script>")])), "htmlHashVariable");
    assert.deepStrictEqual(issues.map((i) => [i.severity, i.elementId]), [["error", "h1"]]);
    issues = forRule(run(form([html("h1", "<script>var n = #form.t.count#;</script>")])), "htmlHashVariable");
    assert.deepStrictEqual(issues.map((i) => i.severity), ["warning"]);
    issues = forRule(run(form([html("h1", "<a onclick=\"go('#requestParam.id?javascript#')\">go</a>")])), "htmlHashVariable");
    assert.strictEqual(issues.length, 1); // an event attribute needs ?javascript;html
    issues = forRule(run(form([html("h1", "<script>var s = `#requestParam.id?javascript#`;</script>")])), "htmlHashVariable");
    assert.strictEqual(issues.length, 1); // no escape protects a backtick string
});

test("3 browser code: clean cases", () => {
    [
        "<script>var id = '#requestParam.id?javascript#';</script>",
        "<script>var n = #requestParam.n?decimal#;</script>",
        "<a onclick=\"go('#requestParam.id?javascript;html#')\">go</a>",
        "<p>#requestParam.id#</p>", // markup, not code: Joget strips tags by default
        "<script>var k = '#envVariable.k#'; var u = '#currentUser.username#';</script>",
        "<script type=\"text/template\">#requestParam.id#</script>",
        "<script>$('#form.x').find('#y')</script>"
    ].forEach((v) => assert.deepStrictEqual(forRule(run(form([html("h1", v)])), "htmlHashVariable"), [], v));
});

// ---- 4 ?noescape ---------------------------------------------------------------------------------------------------

test("4 noescape: alone it is flagged, error when it comes from the address", () => {
    let issues = forRule(run(form([html("h1", "<p>#requestParam.msg?noescape#</p>")])), "noescape");
    assert.deepStrictEqual(issues.map((i) => i.severity), ["error"]);
    issues = forRule(run(form([field("sel", {optionsBinder: plugin("org.joget.plugin.enterprise.JdbcOptionsBinder", {sql: "SELECT a FROM t WHERE b <> '#form.t.b?noescape#'"})})])), "noescape");
    assert.deepStrictEqual(issues.map((i) => i.severity), ["warning"]);
    assert.ok(issues[0].fix.includes("?sql"));
});

test("4 noescape: with an escaping format, on a constant, or without it, nothing", () => {
    ["#requestParam.msg?html;noescape#", "#envVariable.x?noescape#", "#requestParam.msg?html#", "#requestParam.msg#", "noescape"].forEach((v) =>
        assert.deepStrictEqual(forRule(run(form([html("h1", "<p>" + v + "</p>")])), "noescape"), [], v));
});

// ---- 5 plain http --------------------------------------------------------------------------------------------------

test("5 plain http: a JSON tool and a form binder calling http://", () => {
    let issues = forRule(run(process(plugin("org.joget.apps.app.lib.JsonTool", {jsonUrl: "http://api.example.com/v1"})), "process"), "plainHttp");
    assert.deepStrictEqual(issues.map((i) => [i.severity, i.property]), [["warning", "jsonUrl"]]);
    issues = forRule(run(form([], {loadBinder: plugin("org.example.JsonApiFormLoadBinder", {url: " HTTP://api.example.com"})})), "plainHttp");
    assert.strictEqual(issues.length, 1);
});

test("5 plain http: https, localhost, SOAP namespaces, markup and form elements are clean", () => {
    assert.deepStrictEqual(forRule(run(process(plugin("org.joget.apps.app.lib.JsonTool", {jsonUrl: "https://api.example.com"})), "process"), "plainHttp"), []);
    assert.deepStrictEqual(forRule(run(process(plugin("org.joget.apps.app.lib.JsonTool", {jsonUrl: "http://localhost:8080/jw/api"})), "process"), "plainHttp"), []);
    assert.deepStrictEqual(forRule(run(process(plugin("org.joget.apps.app.lib.JsonTool", {jsonUrl: "http://127.0.0.1/x"})), "process"), "plainHttp"), []);
    assert.deepStrictEqual(forRule(run(process(plugin("org.joget.plugin.enterprise.SoapTool", {wsdlUrl: "https://s.example/ws?wsdl", uri: "http://tempuri.org/", soapAction: "http://tempuri.org/Add"})), "process"), "plainHttp"), []);
    assert.deepStrictEqual(forRule(run(process(plugin("org.joget.apps.app.lib.JsonTool", {payload: "<a xmlns=\"http://www.w3.org/1999/xhtml\"/>"})), "process"), "plainHttp"), []);
    assert.deepStrictEqual(forRule(run(form([field("link", {url: "http://example.com"}, "org.joget.apps.form.lib.Link")])), "plainHttp"), []);
});

// ---- 6 risky scripts -----------------------------------------------------------------------------------------------

const bsh = (script) => process(plugin("org.joget.apps.app.lib.BeanShellTool", {script: script}));

test("6 script: Runtime.exec, eval of request input, SQL built from request parameters, bare #requestParam#", () => {
    let issues = forRule(run(bsh("Runtime.getRuntime().exec(\"ls\");"), "process"), "scriptRisk");
    assert.deepStrictEqual(issues.map((i) => i.severity), ["warning"]);
    issues = forRule(run(bsh("new ProcessBuilder(cmd).start();"), "process"), "scriptRisk");
    assert.strictEqual(issues.length, 1);
    issues = forRule(run(bsh("interpreter.eval(request.getParameter(\"code\"));"), "process"), "scriptRisk");
    assert.deepStrictEqual(issues.map((i) => i.severity), ["error"]);
    issues = forRule(run(bsh("String q = \"SELECT * FROM t WHERE id='\" + request.getParameter(\"id\") + \"'\";"), "process"), "scriptRisk");
    assert.deepStrictEqual(issues.map((i) => i.severity), ["error"]);
    assert.ok(/pattern/.test(issues[0].message));
    issues = forRule(run(bsh("int n = #requestParam.n#;"), "process"), "scriptRisk");
    assert.deepStrictEqual(issues.map((i) => i.severity), ["error"]);
    issues = forRule(run(bsh("String s = \"#requestParam.s#\";"), "process"), "scriptRisk");
    assert.deepStrictEqual(issues.map((i) => i.severity), ["warning"]);
    issues = forRule(run(form([html("h1", "<script>eval(location.hash.substring(1));</script>")])), "scriptRisk");
    assert.deepStrictEqual(issues.map((i) => i.severity), ["error"]);
});

test("6 script: clean scripts", () => {
    [
        "PreparedStatement ps = con.prepareStatement(\"SELECT * FROM t WHERE id=?\");\nps.setString(1, request.getParameter(\"id\"));",
        "String s = \"#requestParam.s?java#\";",
        "int n = Integer.parseInt(\"#requestParam.n?java#\");",
        "String sql = \"SELECT a FROM t\" + \" WHERE b = 1\";",
        "String id = \"#requestParam.id?sql#\";", // an escape the developer chose is taken as deliberate
        "return \"exec is a word\";"
    ].forEach((s) => assert.deepStrictEqual(forRule(run(bsh(s), "process"), "scriptRisk"), [], s));
    assert.deepStrictEqual(forRule(run(form([html("h1", "<script>var x = JSON.parse(data); eval('1+1');</script>")])), "scriptRisk"), []);
    assert.deepStrictEqual(forRule(run(form([html("h1", "<p>Runtime.getRuntime().exec</p>")])), "scriptRisk"), []);
});

// ---- engine integration --------------------------------------------------------------------------------------------

test("every rule runs for every builder", () => {
    const ids = ["hardcodedSecret", "sqlHashVariable", "htmlHashVariable", "noescape", "plainHttp", "scriptRisk"].map(SEC);
    ["form", "datalist", "userview", "process"].forEach((b) => {
        const all = Engine.ruleIds("*");
        ids.forEach((id) => assert.ok(all.includes(id), id));
        assert.doesNotThrow(() => Engine.check(b, {}));
    });
});

test("userview menus and list filters are located by their ids", () => {
    const uv = {className: "org.joget.apps.userview.model.Userview", properties: {id: "uv"},
        setting: {className: "org.joget.apps.userview.model.UserviewSetting", properties: {theme: {className: "T", properties: {js: "var k = '" + AWS + "';"}}}},
        categories: [{className: "org.joget.apps.userview.model.UserviewCategory", properties: {id: "category-1"},
            menus: [{className: "org.joget.apps.userview.lib.HtmlPage", properties: {id: "m1", content: "<script>var i = '#requestParam.i#';</script>"}}]}]};
    const issues = run(uv, "userview");
    const theme = forRule(issues, "hardcodedSecret")[0];
    assert.deepStrictEqual([theme.elementId, theme.path], ["", []]);
    assert.ok(/browser/.test(theme.message));
    const menu = forRule(issues, "htmlHashVariable")[0];
    assert.deepStrictEqual([menu.elementId, menu.path], ["m1", ["categories", 0, "menus", 0]]);
    const dl = list(plugin("", {}), {filters: [{id: "filter_0", name: "s", type: {className: "org.joget.apps.datalist.lib.SelectBoxDataListFilterType",
        properties: {optionsBinder: plugin("org.joget.plugin.enterprise.JdbcOptionsBinder", {sql: "select a from t where b='#requestParam.b#'"})}}}]});
    const f = forRule(run(dl, "datalist"), "sqlHashVariable")[0];
    assert.deepStrictEqual([f.elementId, f.path], ["filter_0", ["filters", 0]]);
});

test("issues are deduplicated and capped per rule", () => {
    const same = Array.from({length: 5}, () => "key " + AWS);
    let issues = forRule(run(form([field("t1", {a: same[0], b: same[1]})])), "hardcodedSecret");
    assert.strictEqual(issues.length, 2); // one per property
    const many = Array.from({length: 30}, (_, i) => field("t" + i, {defaultValue: "key " + AWS}));
    issues = forRule(run(form(many)), "hardcodedSecret");
    assert.strictEqual(issues.length, 21);
    assert.strictEqual(issues[issues.length - 1].severity, "info");
    assert.ok(/10 more/.test(issues[issues.length - 1].message));
    Engine.configure({security: {maxIssuesPerRule: 3}});
    issues = forRule(run(form(many)), "hardcodedSecret");
    Engine.configure({});
    assert.strictEqual(issues.length, 4);
});

test("no secret value appears in any issue, from any rule", () => {
    const secrets = [AWS, GH, JWT, SLACK, PASS, APIKEY];
    const data = form([
        field("a", {defaultValue: AWS + " " + GH + " " + JWT + " " + SLACK}),
        field("b", {defaultValue: "password='" + PASS + "' apiKey=" + APIKEY}),
        html("c", "<script>fetch('/x?api_key=" + APIKEY + "&p=#requestParam.p#')</script>")
    ]);
    const issues = run(data);
    assert.ok(issues.length >= 5);
    const all = JSON.stringify(issues.map((i) => [i.message, i.fix]));
    secrets.forEach((s) => assert.ok(!all.includes(s), "leaked " + s));
});

test("a clean definition has no security issues, and odd input does not throw", () => {
    assert.deepStrictEqual(run(form([field("name"), html("h", "<p>Hello #currentUser.firstName#</p>")])), []);
    assert.doesNotThrow(() => run({elements: [null, 5, {properties: null}, {className: "x", properties: {sql: null, script: 7}}], activityPlugins: null}));
    assert.ok(!run({a: {className: "x", properties: {sql: "select '#requestParam.x#"}}}).some((i) => i.severity === "info" && /could not run/.test(i.message)));
});

test("a secret in a template (card) list's column_* item points at that column", () => {
    const card = {id: "applist", binder: {className: "org.joget.apps.datalist.lib.FormRowDataListBinder", properties: {formDefId: "f"}}, columns: [],
        column_title: {id: "column_title", name: "title", format: {className: "x.Formatter", properties: {token: "ghp_" + "a".repeat(36)}}}};
    const issues = run(card, "datalist").filter((i) => i.ruleId === "security.hardcodedSecret");
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].elementId, "column_title");
});
