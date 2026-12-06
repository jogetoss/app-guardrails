/*
 * App Guardrails: BeanShell guardrails. They run for every builder on every BeanShell property ("script" or a name
 * ending in "Script"), by reading the script text in the browser. Warnings only.
 *
 *   common.beanshellUnclosedConnection  a Connection, Statement or ResultSet that is not closed in a finally block
 *   common.beanshellLongRunning         code that tends to run long (the browser cannot time a script, so it reports the causes)
 *   common.beanshellTooLong             a script with more than 100 lines
 *   common.tooManyBeanshell             more than 10 BeanShell scripts in one design
 *
 * A BeanShell property is a script key ("script" or a name ending in "Script") on a plugin whose class name contains
 * "BeanShell", as the App Composer's BeanShell overview decides.
 *
 * The scripts are read by pattern, not run: each message says what was found and where (the line in the script), so the
 * developer can check it. Comments and the text inside quotes are ignored, so a word in a comment or a SQL string
 * does not count. Settings: Engine.configure({beanshell: {maxLines: 100, loopCountLimit: 1000000, maxScripts: 10}}).
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        require("./problems-security-rules.js");
        module.exports = factory(require("./problems-engine.js"));
    } else {
        factory(root.BuilderProblems);
    }
}(typeof self !== "undefined" ? self : this, function (Engine) {
    "use strict";

    if (!Engine.defaults.beanshell) {
        Engine.defaults.beanshell = {maxLines: 100, loopCountLimit: 1000000, maxScripts: 10};
    }
    var shared = Engine.shared;

    /** A BeanShell property: a script key (as AppUtil reads them) on a BeanShell plugin, the way the App Composer's own
     *  BeanShell overview decides. Keys of other plugins ("customJavaScript" on a CustomHTML) are not BeanShell. */
    function isBeanshell(key, node, info, data) {
        if (!shared.isScriptKey(key)) {
            return false;
        }
        // the Code Builder's definition is the script itself: {type: "beanshell", script: "..."}
        if (!node && info && info.path.length === 1 && key === "script" && data && data.type === "beanshell") {
            return true;
        }
        return !!node && typeof node.className === "string" && /beanshell/i.test(node.className);
    }

    // ---- reading the code ----------------------------------------------------------------------------------------

    /** The code with comments removed and the text inside quotes blanked; length and line breaks are kept. */
    function stripCode(src) {
        var out = "", i = 0, n = src.length, c, d, q;
        while (i < n) {
            c = src.charAt(i);
            d = src.charAt(i + 1);
            if (c === "/" && d === "/") {
                while (i < n && src.charAt(i) !== "\n") {
                    out += " ";
                    i++;
                }
            } else if (c === "/" && d === "*") {
                out += "  ";
                i += 2;
                while (i < n && !(src.charAt(i) === "*" && src.charAt(i + 1) === "/")) {
                    out += src.charAt(i) === "\n" ? "\n" : " ";
                    i++;
                }
                out += "  ";
                i += 2;
            } else if (c === "\"" || c === "'") {
                q = c;
                out += q;
                i++;
                while (i < n && src.charAt(i) !== q && src.charAt(i) !== "\n") {
                    if (src.charAt(i) === "\\") {
                        out += " ";
                        i++;
                    }
                    out += " ";
                    i++;
                }
                if (i < n && src.charAt(i) === q) {
                    out += q;
                    i++;
                }
            } else {
                out += c;
                i++;
            }
        }
        return out.substring(0, n);
    }

    /** The index of the bracket that closes the one at open, or -1. */
    function matching(code, open, openCh, closeCh) {
        // a bracket with no close from here means none after it either: remember, so broken code is read once
        var failed = unbalanced[openCh];
        if (failed !== undefined && open >= failed) {
            return -1;
        }
        var depth = 0;
        for (var i = open; i < code.length; i++) {
            if (code.charAt(i) === openCh) {
                depth++;
            } else if (code.charAt(i) === closeCh) {
                depth--;
                if (depth === 0) {
                    return i;
                }
            }
        }
        unbalanced[openCh] = unbalanced[openCh] === undefined ? open : Math.min(unbalanced[openCh], open);
        return -1;
    }
    var unbalanced = {};
    /** Call before reading a new script. */
    function resetReader() {
        unbalanced = {};
    }

    function lineOf(code, index) {
        return code.substring(0, index).split("\n").length;
    }

    /** The bodies of every finally block: [{start, end}] */
    function finallyBlocks(code) {
        var out = [], rx = /\bfinally\s*\{/g, m, close;
        while ((m = rx.exec(code)) !== null) {
            close = matching(code, m.index + m[0].length - 1, "{", "}");
            out.push({start: m.index, end: close < 0 ? code.length : close});
        }
        return out;
    }

    /** Every for and while loop: {header, body, index}, the body being the braces (or the one statement) after it. */
    function loops(code) {
        var out = [], rx = /\b(for|while)\s*\(/g, m, open, close, p, bodyEnd;
        while ((m = rx.exec(code)) !== null) {
            open = m.index + m[0].length - 1;
            close = matching(code, open, "(", ")");
            if (close < 0) {
                continue;
            }
            p = close + 1;
            while (p < code.length && /\s/.test(code.charAt(p))) {
                p++;
            }
            if (code.charAt(p) === "{") {
                bodyEnd = matching(code, p, "{", "}");
                bodyEnd = bodyEnd < 0 ? code.length : bodyEnd;
            } else {
                bodyEnd = code.indexOf(";", p);
                bodyEnd = bodyEnd < 0 ? code.length : bodyEnd;
            }
            out.push({kind: m[1], header: code.substring(open + 1, close), body: code.substring(p, bodyEnd), index: m.index, bodyStart: p});
        }
        return out;
    }

    function where(code, index) {
        return Engine.t("beanshell.where", "(line {0})", [lineOf(code, index)]);
    }

    // ---- unclosed database connections ---------------------------------------------------------------------------

    // a variable that holds a connection, a statement or a result set
    var ACQUIRE = /(?:^|[^\w.])(?:[A-Za-z_][\w.<>\[\]]*\s+)?([A-Za-z_]\w*)\s*=\s*(?:\([\w.]+\)\s*)?((?:[\w.]+\s*\.\s*)?)(getConnection|createStatement|prepareStatement|prepareCall|executeQuery)\s*\(/g;
    var RESOURCE_WORD = {getConnection: "connection", createStatement: "statement", prepareStatement: "statement",
        prepareCall: "statement", executeQuery: "result set"};

    /** The first character after the call whose "(" is at open. */
    function afterCall(code, open) {
        var close = matching(code, open, "(", ")");
        return close < 0 ? "" : code.substring(close + 1).replace(/^\s+/, "").charAt(0);
    }

    /** The translated word for a kind of database resource. */
    function resourceWord(kind) {
        return kind === "connection" ? Engine.t("common.word.connection", "connection")
            : kind === "statement" ? Engine.t("common.word.statement", "statement")
            : Engine.t("common.word.resultSet", "result set");
    }

    function escapeRx(s) {
        return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    /** True when the variable is closed inside a finally block, or declared in a try-with-resources header. */
    function closedSafely(code, name, blocks) {
        var rx = new RegExp("\\b" + escapeRx(name) + "\\b");
        var inFinally = blocks.some(function (b) {
            var text = code.substring(b.start, b.end);
            return new RegExp("\\b" + escapeRx(name) + "\\s*\\.\\s*close\\w*\\s*\\(|\\bclose\\w*\\s*\\([^)]*\\b" + escapeRx(name) + "\\b", "i").test(text);
        });
        if (inFinally) {
            return true;
        }
        // try (Connection con = ds.getConnection()) { ... }
        var tw = /\btry\s*\(/g, m, close;
        while ((m = tw.exec(code)) !== null) {
            close = matching(code, m.index + m[0].length - 1, "(", ")");
            if (close > 0 && rx.test(code.substring(m.index, close))) {
                return true;
            }
        }
        return false;
    }

    Engine.registerCommon("common.beanshellUnclosedConnection", function (data, options, add) {
        shared.scan(data, add, function (value, info, report) {
            if (!isBeanshell(info.key, info.node, info, data)) {
                return;
            }
            resetReader();
            var code = stripCode(value), blocks = finallyBlocks(code), m, found = {}, sources = {}, statements = {};
            ACQUIRE.lastIndex = 0;
            while ((m = ACQUIRE.exec(code)) !== null) {
                // a statement is closed with its connection's statements; remember which statement a result set came from
                var name = m[1], after = afterCall(code, m.index + m[0].length - 1);
                if (m[3] === "createStatement" || m[3] === "prepareStatement" || m[3] === "prepareCall") {
                    statements[name] = true;
                }
                if (after === ".") {
                    continue; // chained: the variable holds what the last call returns, which this does not follow
                }
                if (m[3] === "executeQuery") {
                    var recv = m[2].replace(/[\s.]+$/, "").split(".").pop();
                    // only a JDBC statement's result set; executeQuery on some other service is not one
                    if (!statements[recv]) {
                        continue;
                    }
                    sources[name] = recv;
                }
                if (found[name]) {
                    continue;
                }
                found[name] = true;
                if (closedSafely(code, name, blocks) || new RegExp("\\breturn\\s+" + escapeRx(name) + "\\s*;").test(code)) {
                    continue; // closed, or handed back for the caller to close
                }
                // closing a statement also closes its result sets
                if (m[3] === "executeQuery" && sources[name] && closedSafely(code, sources[name], blocks)) {
                    continue;
                }
                var kind = RESOURCE_WORD[m[3]], line = where(code, m.index + m[0].length), word = resourceWord(kind);
                var owner = shared.ownerName(info.node);
                report({severity: "warning",
                    message: kind === "connection"
                        ? Engine.t("common.beanshellUnclosedConnection.pool",
                            "{0}BeanShell script in \"{1}\" opens the {2} \"{3}\" {4} and does not close it in a finally block. " +
                            "A connection left open never goes back to the pool. Enough of them use up the pool, and then every database call in Joget waits and fails." +
                            " (found by pattern; check the code)", [owner, info.key, word, name, line])
                        : Engine.t("common.beanshellUnclosedConnection.memory",
                            "{0}BeanShell script in \"{1}\" opens the {2} \"{3}\" {4} and does not close it in a finally block. " +
                            "A {2} left open stays attached to the pooled connection and keeps its rows in memory, so memory grows with every run." +
                            " (found by pattern; check the code)", [owner, info.key, word, name, line]),
                    fix: Engine.t("common.beanshellUnclosedConnection.fix",
                        "Close each {0} in a finally block: finally { if ({1} != null) try { {1}.close(); } catch (Exception e) {} }. Close the result set, then the statement, then the connection.",
                        [word, name])});
            }
        }, options);
    });

    // ---- code that tends to run long ----------------------------------------------------------------------------

    // a call that goes to the database or another system, so doing it once per item multiplies the wait
    var SLOW_CALL = /\.\s*(?:executeQuery|prepareStatement|getConnection|openConnection)\s*\(|\b(?:HttpClients?|HttpGet|HttpPost|HttpURLConnection|CloseableHttpClient)\b/;
    var HTTP_CLIENT = /\.\s*openConnection\s*\(|\bHttpURLConnection\b|\bHttpClients?\s*\.|\bCloseableHttpClient\b|\bHttpGet\b|\bHttpPost\b/;
    var TIMEOUT = /setConnectTimeout|setReadTimeout|setSocketTimeout|setConnectionRequestTimeout|RequestConfig|\bTimeout\b|setTimeout/;

    Engine.registerCommon("common.beanshellLongRunning", function (data, options, add) {
        var limit = Engine.optionsFor("beanshell").loopCountLimit > 0 ? Engine.optionsFor("beanshell").loopCountLimit : 1000000;
        shared.scan(data, add, function (value, info, report) {
            if (!isBeanshell(info.key, info.node, info, data)) {
                return;
            }
            resetReader();
            var code = stripCode(value), owner = shared.ownerName(info.node);
            var m, loopList = loops(code), slowLoop = null, sleeper = /\bThread\s*\.\s*sleep\s*\(/.exec(code);
            var tail = Engine.t("common.beanshellLongRunning.tail", "It can hold up the page or the workflow until it finishes (found by pattern; check the code).");
            if (sleeper) {
                report({severity: "warning", message: Engine.t("common.beanshellLongRunning.sleep", "{0}BeanShell script in \"{1}\" pauses with Thread.sleep {2}. {3}",
                        [owner, info.key, where(code, sleeper.index), tail]),
                    fix: Engine.t("common.beanshellLongRunning.sleep.fix", "Do not wait inside the script. Use a deadline or a scheduled job (the Process Builder's deadline, or a Scheduler) for work that has to happen later.")});
            }
            loopList.forEach(function (l) {
                if (/^\s*(true|1|1\s*==\s*1)\s*$/.test(l.header) || /^\s*;\s*;\s*$/.test(l.header)) {
                    if (!/\b(break|return|throw)\b/.test(l.body) && !/[}]\s*$/.test(code.substring(0, l.index))) {
                        report({severity: "warning", message: Engine.t("common.beanshellLongRunning.endless", "{0}BeanShell script in \"{1}\" has a loop that never ends {2} (no break or return inside it). {3}",
                                [owner, info.key, where(code, l.index), tail]),
                            fix: Engine.t("common.beanshellLongRunning.endless.fix", "Give the loop an end condition, or a break.")});
                    }
                }
                var bound = l.kind === "for" ? /;[^;]*?\b\w+\s*<=?\s*(\d+)\s*(?:;|$)/.exec(l.header) : null;
                if (bound && parseInt(bound[1], 10) >= limit) {
                    report({severity: "warning", message: Engine.t("common.beanshellLongRunning.bigLoop", "{0}BeanShell script in \"{1}\" loops up to {2} times {3}. {4}",
                            [owner, info.key, bound[1], where(code, l.index), tail]),
                        fix: Engine.t("common.beanshellLongRunning.bigLoop.fix", "Process in smaller batches, or let the database do the work in one query.")});
                }
                if (!slowLoop && SLOW_CALL.test(l.body)) {
                    slowLoop = l;
                }
            });
            if (slowLoop) {
                report({severity: "warning", message: Engine.t("common.beanshellLongRunning.slowLoop",
                        "{0}BeanShell script in \"{1}\" calls the database or another system inside a loop {2}: one call for every item, so the wait grows with the number of items. {3}",
                        [owner, info.key, where(code, slowLoop.index), tail]),
                    fix: Engine.t("common.beanshellLongRunning.slowLoop.fix", "Read everything in one query before the loop (use IN or a join), or move the call out of the loop.")});
            }
            if (HTTP_CLIENT.test(code) && !TIMEOUT.test(code)) {
                m = HTTP_CLIENT.exec(code);
                report({severity: "warning", message: Engine.t("common.beanshellLongRunning.noTimeout",
                        "{0}BeanShell script in \"{1}\" calls another system over HTTP {2} without a connect or read timeout, so it can wait for ever if that system does not answer. {3}",
                        [owner, info.key, where(code, m.index), tail]),
                    fix: Engine.t("common.beanshellLongRunning.noTimeout.fix", "Set a timeout, for example conn.setConnectTimeout(5000); conn.setReadTimeout(10000);.")});
            }
        }, options);
    });

    // ---- a long script -------------------------------------------------------------------------------------------

    Engine.registerCommon("common.beanshellTooLong", function (data, options, add) {
        var o = Engine.optionsFor("beanshell"), max = o.maxLines > 0 ? o.maxLines : 100;
        shared.scan(data, add, function (value, info, report) {
            if (!isBeanshell(info.key, info.node, info, data)) {
                return;
            }
            var lines = stripCode(value).split("\n").filter(function (l) {
                return l.trim() !== "";
            }).length;
            if (lines > max) {
                report({severity: "warning",
                    message: Engine.t("common.beanshellTooLong", "{0}BeanShell script in \"{1}\" has {2} lines of code (more than {3}). Long scripts are hard to test and to keep.",
                        [shared.ownerName(info.node), info.key, lines, max]),
                    fix: Engine.t("common.beanshellTooLong.fix", "Move the logic into a plugin (or a shared class), and keep the script as a short call.")});
            }
        }, options);
    });

    // ---- many scripts in one design ------------------------------------------------------------------------------

    /** The translated name of the kind of design a builder edits. */
    function designName(builder) {
        return builder === "form" ? Engine.t("common.tooManyBeanshell.design.form", "form")
            : builder === "datalist" ? Engine.t("common.tooManyBeanshell.design.list", "list")
            : builder === "userview" ? Engine.t("common.tooManyBeanshell.design.ui", "UI")
            : builder === "process" ? Engine.t("common.tooManyBeanshell.design.package", "package")
            : Engine.t("common.tooManyBeanshell.design.other", "design");
    }

    Engine.registerCommon("common.tooManyBeanshell", function (data, options, add, ctx) {
        var o = Engine.optionsFor("beanshell"), max = o.maxScripts > 0 ? o.maxScripts : 10, count = 0;
        Engine.walkStrings(data, function (value, info) {
            if (isBeanshell(info.key, info.node, info, data) && value.trim() !== "") {
                count++;
            }
        });
        if (count > max) {
            add({severity: "warning", elementId: "", path: [],
                message: Engine.t("common.tooManyBeanshell", "This {0} has {1} BeanShell scripts (more than {2}). Each one runs on the server whenever its part of the app is used, so many of them add up, and they are hard to find and test.",
                    [designName(ctx && ctx.builder), count, max]),
                fix: Engine.t("common.tooManyBeanshell.fix", "Merge scripts that do the same job, move shared logic into a plugin, or use a built-in plugin where one fits.")});
        }
    });

    return Engine;
}));
