"use strict";
const test = require("node:test");
const assert = require("node:assert");
const Engine = require("../../main/resources/resources/js/problems-engine.js");
require("../../main/resources/resources/js/problems-security-rules.js");
require("../../main/resources/resources/js/problems-beanshell-rules.js");

const tool = (script) => ({activityPlugins: {"p1::act1": {className: "org.joget.apps.app.lib.BeanShellTool", properties: {id: "act1", script: script}}}, xpdl: {Package: {"-Id": "app"}}});
const run = (script, id) => Engine.check("process", tool(script)).filter((i) => i.ruleId === "common." + id);
const msgs = (issues) => issues.map((i) => i.message).join("\n");

// ---- unclosed connections ------------------------------------------------------------------------------------------

const CLOSED = [
    "Connection con = null;", "PreparedStatement ps = null;", "ResultSet rs = null;",
    "try {", "  con = ds.getConnection();", "  ps = con.prepareStatement(\"select 1\");", "  rs = ps.executeQuery();",
    "} finally {", "  if (rs != null) try { rs.close(); } catch (Exception e) {}",
    "  if (ps != null) try { ps.close(); } catch (Exception e) {}",
    "  if (con != null) try { con.close(); } catch (Exception e) {}", "}"].join("\n");

test("unclosed: a script that closes all three in finally is clean", () => {
    assert.deepStrictEqual(run(CLOSED, "beanshellUnclosedConnection"), []);
});

test("unclosed: a connection never closed is reported as a leaked connection, with its line", () => {
    const issues = run("Connection con = ds.getConnection();\ncon.commit();", "beanshellUnclosedConnection");
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].severity, "warning");
    assert.strictEqual(issues[0].elementId, "act1");
    assert.match(issues[0].message, /connection "con" \(line 1\)/);
    assert.match(issues[0].message, /never goes back to the pool/);
});

test("unclosed: close() outside finally still counts as not safe", () => {
    const issues = run("con = ds.getConnection();\ntry { x(); con.close(); } catch (Exception e) {}", "beanshellUnclosedConnection");
    assert.strictEqual(issues.length, 1);
});

test("unclosed: only the connection closed leaves the statement and result set reported as memory growth", () => {
    const code = "con = null; ps = null; rs = null;\ntry { con = ds.getConnection(); ps = con.prepareStatement(\"s\"); rs = ps.executeQuery(); }\nfinally { con.close(); }";
    const issues = run(code, "beanshellUnclosedConnection");
    assert.strictEqual(issues.length, 2);
    assert.ok(issues.every((i) => /memory/.test(i.message)), msgs(issues));
});

test("unclosed: closing the statement covers its result set; try-with-resources is safe", () => {
    assert.deepStrictEqual(run("try { con = ds.getConnection(); ps = con.prepareStatement(\"s\"); rs = ps.executeQuery(); } finally { ps.close(); con.close(); }", "beanshellUnclosedConnection"), []);
    assert.deepStrictEqual(run("try (Connection con = ds.getConnection()) { x(); }", "beanshellUnclosedConnection"), []);
});

test("unclosed: a finally that mentions the variable without closing it does not count", () => {
    assert.strictEqual(run("try { con = ds.getConnection(); } finally { con = null; }", "beanshellUnclosedConnection").length, 1);
});

test("unclosed: words in comments and strings are ignored; scripts with no database calls are clean", () => {
    assert.deepStrictEqual(run("// con = ds.getConnection();\nString s = \"con = ds.getConnection()\";", "beanshellUnclosedConnection"), []);
    assert.deepStrictEqual(run("return \"ok\";", "beanshellUnclosedConnection"), []);
});

test("unclosed: runs on a form BeanShell plugin property, not on other properties or on JavaScript of other plugins", () => {
    const form = {className: "org.joget.apps.form.model.Form", properties: {id: "f1", tableName: "f1"}, elements: [
        {className: "org.joget.apps.form.model.Section", properties: {id: "s"}, elements: [{className: "org.joget.apps.form.model.Column", properties: {}, elements: [
            {className: "org.joget.apps.form.lib.TextField", properties: {id: "t1", label: "con = ds.getConnection();", validator: {className: "org.joget.plugin.enterprise.BeanShellValidator", properties: {script: "con = ds.getConnection();"}}}}]}]}]};
    const issues = Engine.check("form", form).filter((i) => i.ruleId === "common.beanshellUnclosedConnection");
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].elementId, "t1");
});

// ---- long running --------------------------------------------------------------------------------------------------

test("long running: Thread.sleep", () => {
    const issues = run("Thread.sleep(5000);", "beanshellLongRunning");
    assert.strictEqual(issues.length, 1);
    assert.match(issues[0].message, /Thread\.sleep \(line 1\)/);
});

test("long running: a loop that never ends is reported, one with a break is not", () => {
    assert.strictEqual(run("while (true) {\n x();\n}", "beanshellLongRunning").length, 1);
    assert.strictEqual(run("for (;;) { x(); }", "beanshellLongRunning").length, 1);
    assert.deepStrictEqual(run("while (true) { if (done()) break; }", "beanshellLongRunning"), []);
});

test("long running: a very large loop bound; a small one is fine", () => {
    assert.strictEqual(run("for (int i = 0; i < 5000000; i++) { x(); }", "beanshellLongRunning").length, 1);
    assert.deepStrictEqual(run("for (int i = 0; i < 500; i++) { x(); }", "beanshellLongRunning"), []);
});

test("long running: a database call inside a loop, but not before the loop", () => {
    const inLoop = run("for (String id : ids) {\n  ps = con.prepareStatement(\"select 1\");\n}", "beanshellLongRunning");
    assert.strictEqual(inLoop.length, 1);
    assert.match(inLoop[0].message, /inside a loop \(line 1\)/);
    assert.deepStrictEqual(run("ps = con.prepareStatement(\"select 1\");\nfor (String id : ids) { x(id); }", "beanshellLongRunning"), []);
    // writing rows one by one is the normal way, so it is not reported
    assert.deepStrictEqual(run("for (String r : rows) { ps.setString(1, r); ps.executeUpdate(); }", "beanshellLongRunning"), []);
});

test("long running: an HTTP call with no timeout; with a timeout it is fine", () => {
    assert.strictEqual(run("conn = new URL(u).openConnection();\nconn.connect();", "beanshellLongRunning").length, 1);
    assert.deepStrictEqual(run("conn = new URL(u).openConnection();\nconn.setConnectTimeout(5000);\nconn.setReadTimeout(5000);", "beanshellLongRunning"), []);
});

test("long running: a plain script and a script that only mentions the words in comments are clean", () => {
    assert.deepStrictEqual(run("String s = \"Thread.sleep(1)\"; // while (true) {}\nreturn s;", "beanshellLongRunning"), []);
});

// ---- too long ------------------------------------------------------------------------------------------------------

test("too long: over 100 lines of code warns; blank lines and comments do not count", () => {
    const code = (n) => Array.from({length: n}, (_, i) => "int a" + i + " = " + i + ";").join("\n");
    assert.deepStrictEqual(run(code(100), "beanshellTooLong"), []);
    const issues = run(code(101), "beanshellTooLong");
    assert.strictEqual(issues.length, 1);
    assert.match(issues[0].message, /101 lines/);
    assert.deepStrictEqual(run(code(100) + "\n\n\n// a comment\n/* more\ncomment */", "beanshellTooLong"), []);
});

test("too long: the limit can be changed", () => {
    Engine.configure({beanshell: {maxLines: 3}});
    try {
        assert.strictEqual(run("a();\nb();\nc();\nd();", "beanshellTooLong").length, 1);
    } finally {
        Engine.options.beanshell = {};
    }
});

test("every new rule can be switched off", () => {
    const off = Engine.check("process", tool("Thread.sleep(1);\ncon = ds.getConnection();"), {disabledRules: ["common.beanshellLongRunning", "common.beanshellUnclosedConnection", "common.beanshellTooLong"]});
    assert.deepStrictEqual(off.filter((i) => /beanshell/.test(i.ruleId)), []);
});

test("long running: counters that are not loop counts, exits by throw, do-while and new URL are not reported", () => {
    ["while (total >= 1000000) { total = total / 10; }", "for (i = n; i > 1000000000; i--) {}", "for (i = 0; i < 1000000 / 1000; i++) { x(); }",
        "while (true) { if (a == null) { throw new Exception(); } }", "do { if (x) break; } while (true);",
        "u = new URL(base); p = u.getPath();"].forEach((c) => assert.deepStrictEqual(run(c, "beanshellLongRunning"), [], c));
    assert.strictEqual(run("for (int i = 0; i < 2000000; i++) { x(); }", "beanshellLongRunning").length, 1);
});

test("unclosed: executeQuery on a non-JDBC object, a returned connection and a chained call are not reported; finally that only mentions the name is", () => {
    ["result = searchService.executeQuery(q);", "con = ds.getConnection();\nreturn con;", "rows = ds.getConnection().prepareStatement(\"x\").executeQuery();"]
        .forEach((c) => assert.deepStrictEqual(run(c, "beanshellUnclosedConnection"), [], c));
    assert.strictEqual(run("try { con = ds.getConnection(); } finally { log(con); closeAll(); }", "beanshellUnclosedConnection").length, 1);
    assert.deepStrictEqual(run("try { con = ds.getConnection(); } finally { DbUtil.closeQuietly(con); }", "beanshellUnclosedConnection"), []);
});

test("broken scripts are read in a short time", () => {
    const t = Date.now();
    run("for (".repeat(20000), "beanshellLongRunning");
    run("finally {\n".repeat(10000), "beanshellUnclosedConnection");
    assert.ok(Date.now() - t < 2000, "took " + (Date.now() - t) + " ms");
});

test("too many scripts: more than 10 in one design warns once with the count; 10 or fewer does not; blank ones do not count", () => {
    const many = (n, blank) => {
        const acts = {};
        for (let i = 0; i < n; i++) acts["p1::a" + i] = {className: "org.joget.apps.app.lib.BeanShellTool", properties: {id: "a" + i, script: "x" + i + "();"}};
        for (let i = 0; i < (blank || 0); i++) acts["p1::b" + i] = {className: "org.joget.apps.app.lib.BeanShellTool", properties: {id: "b" + i, script: "  "}};
        return {activityPlugins: acts, xpdl: {Package: {"-Id": "app"}}};
    };
    const at = (d) => Engine.check("process", d).filter((i) => i.ruleId === "common.tooManyBeanshell");
    assert.deepStrictEqual(at(many(10, 5)), []);
    const issues = at(many(11));
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].severity, "warning");
    assert.match(issues[0].message, /This package has 11 BeanShell scripts \(more than 10\)/);
    Engine.configure({beanshell: {maxScripts: 3}});
    try { assert.strictEqual(at(many(4)).length, 1); } finally { Engine.options.beanshell = {}; }
});

test("only BeanShell plugins count: a script key on another plugin (custom JavaScript) is not a BeanShell script", () => {
    const html = (i) => ({className: "org.joget.apps.form.lib.CustomHTML", properties: {id: "h" + i, customJavaScript: "con = ds.getConnection(); Thread.sleep(1);\n" + "x();\n".repeat(150)}});
    const form = {className: "org.joget.apps.form.model.Form", properties: {id: "f1", tableName: "f1"}, elements: [
        {className: "org.joget.apps.form.model.Section", properties: {id: "s"}, elements: [{className: "org.joget.apps.form.model.Column", properties: {},
            elements: Array.from({length: 12}, (_, i) => html(i))}]}]};
    const hits = Engine.check("form", form).filter((i) => /beanshell|tooManyBeanshell/i.test(i.ruleId));
    assert.deepStrictEqual(hits, []);
});

// ---- the Code Builder keeps the script at the root of its definition ------------------------------------------------

test("Code Builder: a beanshell script is checked as BeanShell; a script of another language is not", () => {
    const leak = "Connection con = ds.getConnection();\ncon.commit();";
    const bsh = Engine.check("code", {properties: {id: "cs-1"}, type: "beanshell", script: leak}).filter((i) => i.ruleId === "common.beanshellUnclosedConnection");
    assert.strictEqual(bsh.length, 1);
    assert.match(bsh[0].message, /connection "con" \(line 1\)/);
    const js = Engine.check("code", {properties: {id: "cs-2"}, type: "javascript", script: leak}).filter((i) => i.ruleId === "common.beanshellUnclosedConnection");
    assert.deepStrictEqual(js, []);
});

test("Code Builder: a script in another language is checked for secrets only, with no BeanShell advice", () => {
    const security = (type, script) => Engine.check("code", {properties: {id: "cs-1"}, type: type, script: script}).map((i) => i.ruleId);
    assert.deepStrictEqual(security("javascript", "var id = '#requestParam.id#';"), []);
    assert.deepStrictEqual(security("sql", "select * from t where a = '#requestParam.a?noescape#'"), []);
    assert.deepStrictEqual(security("text", "Runtime.getRuntime().exec(x) and #requestParam.q#"), []);
    assert.deepStrictEqual(security("javascript", "var t = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';"), ["security.hardcodedSecret"]);
    assert.ok(security("beanshell", "Runtime.getRuntime().exec(request.getParameter(\"c\"));").indexOf("security.scriptRisk") >= 0);
    assert.deepStrictEqual(security(undefined, "Runtime.getRuntime().exec(x);").filter((r) => r === "common.beanshellUnclosedConnection"), []);
});

test("long running: the loop count limit can be changed under beanshell", () => {
    Engine.configure({beanshell: {loopCountLimit: 100}});
    try {
        assert.strictEqual(run("for (int i = 0; i < 5000; i++) { x(); }", "beanshellLongRunning").length, 1);
    } finally {
        Engine.options.beanshell = {};
    }
    assert.deepStrictEqual(run("for (int i = 0; i < 5000; i++) { x(); }", "beanshellLongRunning"), []);
});
