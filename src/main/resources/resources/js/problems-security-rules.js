/*
 * App Guardrails: security rules. They run for every builder (form, datalist, userview, process) on any definition,
 * by reading every string in it with Engine.walkStrings. Ported from the App Review engine (Secrets.PATTERNS,
 * HardcodedSecretsRule, JdbcBinderSqlRule + SqlClassifier, HashVarDatalistBinderRule, HashVarEmailRule,
 * HashVarBrowserCodeRule, NoescapeRule, PlainHttpRule, JsonToolRule) and checked against jw-community AppUtil
 * (hash variable formats) and the bundled plugins (which properties hold SQL).
 *
 * How a hash variable is escaped (AppUtil.processHashVariable): the format is the text after the LAST "?", split on
 * ";", and is only taken as a format when its first part is a known one (html, java, javascript, json, nl2br,
 * img2base64, regex, sql, url, xml, separator..., expression, decimal..., noescape). With no escaping format the value
 * only goes through StringUtil.stripHtmlRelaxed, which protects HTML, not SQL or JavaScript.
 *
 * Where an issue points (elementId, path, occurrence), from the string's key path:
 *   a form element (Engine.walk)           its id, its index path, its occurrence
 *   a userview menu or category            properties.id, the key path to it, e.g. ["categories", 0, "menus", 2], 0
 *   a list column, row action, action, filter  its top-level id, e.g. ["filters", 1], 0
 *   a process tool or participant mapping  the id after "::" in the activityPlugins / participants key
 *                                          "<process>::<id>", path ["activityPlugins", "<key>"], 0, and processId
 *                                          (as problems-process-rules.js does)
 *   anything else (form binders, the list binder, the UI setting)  "" and [] (the whole definition)
 * Every issue also carries property (the key the string sits under) and keyPath (the full key path to the string).
 *
 * Secrets: an issue never carries the value it found, only the kind of credential and where it is.
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./problems-engine.js"));
    } else {
        factory(root.BuilderProblems);
    }
}(typeof self !== "undefined" ? self : this, function (Engine) {
    "use strict";

    // Engine.configure({security: {maxIssuesPerRule: 20}}) overrides these
    if (!Engine.defaults.security) {
        Engine.defaults.security = {maxIssuesPerRule: 20};
    }

    // ---- hash variables ------------------------------------------------------------------------------------------

    // #prefix.name# or #prefix.name?format#, on one line
    var HASH_VAR = /#([A-Za-z_]\w*)\.([^#\n]+)#/g;
    // escaping formats; "noescape", "nl2br", "img2base64" and "separator" are formats that do not escape
    var ESCAPING = ["html", "java", "javascript", "json", "sql", "url", "xml", "regex", "expression"];
    var FORMATS = ESCAPING.concat(["noescape", "nl2br", "img2base64"]);
    // values set by the developer or the platform, never by a visitor; #beanshell.x# runs the developer's own script,
    // which often returns a SQL or HTML fragment on purpose, so escaping it would break it
    var CONSTANT_PREFIXES = ["appDef", "appResource", "appVariable", "envVariable", "sysVariable", "date", "dateEN",
        "dateLocale", "platform", "i18n", "exp", "beanshell"];
    // the request attributes taken from the page address
    var REQUEST_URL_PARTS = ["querystring", "requesturi", "requesturl"];

    /** The format parts of a hash variable body, or [] when Joget would not read them as a format. */
    function formatsOf(body) {
        var q = body.lastIndexOf("?");
        if (q < 0) {
            return [];
        }
        var parts = body.substring(q + 1).split(";"), first = parts[0];
        if (body.substring(q + 1).indexOf("}") >= 0 ||
                !(FORMATS.indexOf(first) >= 0 || first.indexOf("decimal") === 0 || first.indexOf("separator") === 0)) {
            return [];
        }
        return parts;
    }

    function has(list, x) {
        return list.indexOf(x) >= 0;
    }

    function escapes(formats) {
        return formats.some(function (f) {
            return has(ESCAPING, f) || f.indexOf("decimal") === 0;
        });
    }

    /** "url" when anyone can set the value with a link, "constant" when only the developer can, else "data". */
    function sourceOf(prefix, name) {
        if (prefix === "requestParam") {
            return "url";
        }
        if (prefix === "request") {
            return has(REQUEST_URL_PARTS, String(name).split("?")[0].toLowerCase()) ? "url" : "data";
        }
        return has(CONSTANT_PREFIXES, prefix) ? "constant" : "data";
    }

    /** Every hash variable in s: {text, prefix, name, formats, index}. */
    function hashVars(s) {
        var out = [], m;
        HASH_VAR.lastIndex = 0;
        while ((m = HASH_VAR.exec(s)) !== null) {
            out.push({text: m[0], prefix: m[1], name: m[2], formats: formatsOf(m[2]), index: m.index});
        }
        return out;
    }

    function isHashVar(s) {
        return /^#[A-Za-z_]\w*\.[^#\n]+#$/.test(String(s).trim());
    }

    // ---- property kinds ------------------------------------------------------------------------------------------

    /** A property Joget passes to the database: the names AppUtil.getPropertyDefaultHashEscapeFormat treats as SQL. */
    function isSqlKey(key) {
        key = String(key);
        var lower = key.toLowerCase();
        return key === "sql" || key === "query" || key === "extraCondition" || /(Sql|SQL|Query|ExtraCondition)$/.test(key) ||
                /_sql$|_query$/.test(lower);
    }

    /** A BeanShell property (AppUtil: "script" or ending in "Script"). */
    function isScriptKey(key) {
        return key === "script" || /Script$/.test(String(key));
    }

    function simpleName(node) {
        var cls = node && typeof node.className === "string" ? node.className : "";
        return cls.substring(cls.lastIndexOf(".") + 1);
    }

    // the plugins whose SQL properties are SQL whatever they hold
    var SQL_PLUGIN = /^(Jdbc|DatabaseWizard)|^(DatabaseUpdateTool|FormRowDataListBinder|AdvancedFormRowDataListBinder|SqlChartMenu)$/;
    var LOOKS_LIKE_SQL = /\b(select|insert|update|delete|merge|where|from|values|set|call|exec)\b/i;

    function sqlText(key, value, owner) {
        if (!isSqlKey(key)) {
            return false;
        }
        return key === "extraCondition" || /ExtraCondition$/.test(String(key)) || SQL_PLUGIN.test(simpleName(owner)) ||
                LOOKS_LIKE_SQL.test(value);
    }

    // ---- browser-side code (port of App Review BrowserCode) -----------------------------------------------------

    var THEME_JS_KEY = "js";

    function insideScript(s, pos) {
        var lower = s.toLowerCase(), open = lower.lastIndexOf("<script", pos);
        return open >= 0 && lower.lastIndexOf("</script", pos) < open;
    }

    function insideTag(s, pos) {
        return s.lastIndexOf("<", pos) > s.lastIndexOf(">", pos);
    }

    function eventAttributes(s) {
        var re = /\bon[a-z]+\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, out = [], m;
        while ((m = re.exec(s)) !== null) {
            var value = m[1] !== undefined ? m[1] : m[2];
            var start = m.index + m[0].length - value.length - 1;
            out.push({at: m.index, start: start, end: start + value.length});
        }
        return out;
    }

    function insideEventAttribute(s, pos) {
        return eventAttributes(s).some(function (a) {
            return pos >= a.start && pos < a.end && insideTag(s, a.at);
        });
    }

    function browserSide(key, s, pos) {
        return key === THEME_JS_KEY || insideScript(s, pos) || insideEventAttribute(s, pos);
    }

    function runsInline(attributes) {
        if (/\bsrc\s*=/i.test(attributes)) {
            return false;
        }
        var type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attributes);
        if (!type) {
            return true;
        }
        var t = type[1].toLowerCase();
        return t.indexOf("javascript") >= 0 || t.indexOf("ecmascript") >= 0 || t === "module";
    }

    /** Where JavaScript runs in s: [{start, end, attribute}]. */
    function codeSpans(key, s) {
        var out = [];
        if (!s) {
            return out;
        }
        if (key === THEME_JS_KEY) {
            return [{start: 0, end: s.length, attribute: false}];
        }
        var open = /<script\b([^>]*)>/gi, m, from = 0;
        while (true) {
            open.lastIndex = from;
            m = open.exec(s);
            if (!m) {
                break;
            }
            var bodyStart = m.index + m[0].length;
            var close = s.toLowerCase().indexOf("</script", bodyStart);
            var end = close >= 0 ? close : s.length;
            if (runsInline(m[1])) {
                out.push({start: bodyStart, end: end, attribute: false});
            }
            from = Math.max(end, bodyStart);
            if (close < 0) {
                break;
            }
        }
        eventAttributes(s).forEach(function (a) {
            if (insideTag(s, a.at) && !insideScript(s, a.at)) {
                out.push({start: a.start, end: a.end, attribute: true});
            }
        });
        return out;
    }

    /** "bare", "quoted", "template" or "comment": where pos sits in the code that starts at from. */
    function contextAt(code, from, pos) {
        var stack = [], i = from, c, top, nl, close;
        while (i < pos) {
            c = code.charAt(i);
            top = stack.length ? stack[stack.length - 1] : null;
            if (top === null || top === "}") {
                if (c === "/" && i + 1 < pos && code.charAt(i + 1) === "/") {
                    nl = code.indexOf("\n", i);
                    if (nl < 0 || nl >= pos) {
                        return "comment";
                    }
                    i = nl;
                    continue;
                }
                if (c === "/" && i + 1 < pos && code.charAt(i + 1) === "*") {
                    close = code.indexOf("*/", i + 2);
                    if (close < 0 || close + 2 > pos) {
                        return "comment";
                    }
                    i = close + 2;
                    continue;
                }
                if (c === "'" || c === "\"" || c === "`") {
                    stack.push(c);
                } else if (top !== null && c === "}") {
                    stack.pop();
                } else if (top !== null && c === "{") {
                    stack.push("}");
                }
            } else if (c === "\\") {
                i++;
            } else if (c === top) {
                stack.pop();
            } else if (top === "`" && c === "$" && i + 1 < pos && code.charAt(i + 1) === "{") {
                stack.push("}");
                i++;
            } else if (top !== "`" && c === "\n") {
                stack.pop();
            }
            i++;
        }
        top = stack.length ? stack[stack.length - 1] : null;
        if (top === null || top === "}") {
            return "bare";
        }
        return top === "`" ? "template" : "quoted";
    }

    // ---- where an issue points ----------------------------------------------------------------------------------

    var LIST_ARRAYS = ["columns", "rowActions", "actions", "filters"];

    function locate(data, keyPath, formEntries) {
        var where = {elementId: "", path: [], occurrence: 0}, cur = data, i, k, entry;
        for (i = 0; i < keyPath.length; i++) {
            k = keyPath[i];
            if (!cur || typeof cur !== "object") {
                break;
            }
            cur = cur[k];
            if (!cur || typeof cur !== "object" || Array.isArray(cur)) {
                continue;
            }
            entry = null;
            for (var j = 0; j < formEntries.length; j++) {
                if (formEntries[j].node === cur) {
                    entry = formEntries[j];
                    break;
                }
            }
            if (entry) {
                where = {elementId: entry.id, path: entry.path, occurrence: entry.occurrence};
            } else if (i === 1 && (keyPath[0] === "activityPlugins" || keyPath[0] === "participants") && String(k).indexOf("::") > 0) {
                where = {elementId: String(k).substring(String(k).indexOf("::") + 2), path: keyPath.slice(0, 2), occurrence: 0,
                    processId: String(k).substring(0, String(k).indexOf("::"))};
            } else if (i === 1 && (has(LIST_ARRAYS, keyPath[0]) || /^(column|rowAction|action)_/.test(String(keyPath[0]))) && typeof cur.id === "string" && cur.id !== "") {
                where = {elementId: cur.id, path: keyPath.slice(0, 2), occurrence: 0};
            } else if (i === 0 && /^(column|rowAction|action)_/.test(String(k)) && typeof cur.id === "string" && cur.id !== "") {
                // a template list's item held directly under its placeholder key
                where = {elementId: cur.id, path: keyPath.slice(0, 1), occurrence: 0};
            } else if (cur.className !== undefined && cur.properties && typeof cur.properties.id === "string" &&
                    cur.properties.id !== "" && /^(categories|menus)$/.test(String(keyPath[i - 1]))) {
                where = {elementId: cur.properties.id, path: keyPath.slice(0, i + 1), occurrence: 0};
            }
        }
        return where;
    }

    /**
     * Calls fn(value, info, report) for each string; report(extra) adds an issue at the string's element. Issues
     * with the same element, property and message are reported once, and at most maxIssuesPerRule per rule; the rest
     * are counted in one info issue.
     */
    function scan(data, add, fn, options) {
        // a per-call or per-builder setting wins over the "security" defaults
        var o = Object.assign({}, Engine.optionsFor("security"), options && options.maxIssuesPerRule !== undefined ? {maxIssuesPerRule: options.maxIssuesPerRule} : {});
        var max = o.maxIssuesPerRule > 0 ? o.maxIssuesPerRule : 20;
        var formEntries = Engine.walk(data), seen = {}, count = 0, over = 0;
        Engine.walkStrings(data, function (value, info) {
            if (value === "" || isProtected(value)) {
                return;
            }
            fn(value, info, function (extra) {
                var where = locate(data, info.path, formEntries);
                var dedup = where.elementId + "\u0000" + where.path.join("/") + "\u0000" + info.key + "\u0000" + extra.message;
                if (seen[dedup]) {
                    return;
                }
                seen[dedup] = true;
                if (count >= max) {
                    over++;
                    return;
                }
                count++;
                var issue = {elementId: where.elementId, path: where.path, occurrence: where.occurrence,
                    property: String(info.key), keyPath: info.path.slice()};
                if (where.processId !== undefined) {
                    issue.processId = where.processId;
                }
                Object.keys(extra).forEach(function (x) {
                    issue[x] = extra[x];
                });
                add(issue);
            });
        });
        if (over > 0) {
            add({severity: "info", elementId: "", path: [], occurrence: 0,
                message: over === 1 ? Engine.t("security.moreIssues.one", "{0} more issue of this kind are not shown.", [over])
                        : Engine.t("security.moreIssues.many", "{0} more issues of this kind are not shown.", [over]),
                fix: Engine.t("security.moreIssues.fix", "Fix the issues above first, or raise security.maxIssuesPerRule.")});
        }
    }

    /**
     * The Code Builder keeps one script at the root of its definition, in a language it names ({type, script}). Only a
     * BeanShell script gets the code rules; a script in another language is checked for secrets and nothing else,
     * because the BeanShell and hash-variable advice would be wrong for it.
     */
    function foreignCode(data, info) {
        return !info.node && info.path.length === 1 && info.key === "script" && typeof data.type === "string" && data.type !== "beanshell";
    }

    /** A plugin password property as the builder holds it: encrypted (%%%%...%%%%) or masked (****SECURE_VALUE****-n). */
    function isProtected(value) {
        return value.indexOf("%%%%") >= 0 || value.indexOf("****SECURE_VALUE****") >= 0;
    }

    function ownerName(node) {
        var n = simpleName(node);
        return n ? Engine.t("security.owner.named", "The {0} ", [n]) : Engine.t("security.owner.anonymous", "The ");
    }

    // ---- 1 hardcoded secrets ------------------------------------------------------------------------------------

    var CREDENTIAL_NAME = "\\b(?:api[_-]?key|api[_-]?secret|secret[_-]?key|client[_-]?secret" +
            "|access[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)\\b";
    var CREDENTIAL_ASSIGNMENT = new RegExp(CREDENTIAL_NAME + "\\s*[=:]\\s*[\"']?([A-Za-z0-9][A-Za-z0-9._+/-]{7,})", "gi");
    function apiKeyName() {
        return Engine.t("security.secret.apiKey", "API key or secret");
    }
    // label (the key of its results), name (its text for the reader), pattern, the fixed prefix that may be shown, and which group holds the value (0 = the whole match)
    var SECRET_PATTERNS = [
        {label: "PEM private key", name: function () {
                return Engine.t("security.secret.pem", "PEM private key");
            }, rx: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g, shown: "-----BEGIN PRIVATE KEY-----", group: -1},
        {label: "AWS access key id", name: function () {
                return Engine.t("security.secret.aws", "AWS access key id");
            }, rx: /\bAKIA[0-9A-Z]{16}\b/g, shown: "AKIA****", group: 0},
        {label: "Slack token", name: function () {
                return Engine.t("security.secret.slack", "Slack token");
            }, rx: /\bxox[baprs]-[0-9A-Za-z-]{10,}/g, shown: "xox?-****", group: 0},
        {label: "JWT-like token", name: function () {
                return Engine.t("security.secret.jwt", "JWT-like token");
            }, rx: /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\./g, shown: "eyJ****", group: 0},
        {label: "literal password", name: function () {
                return Engine.t("security.secret.password", "literal password");
            }, rx: /password\s*[=:]\s*['"]([^'"]{6,})['"]/gi, shown: "", group: 1},
        {label: "GitHub token", name: function () {
                return Engine.t("security.secret.github", "GitHub token");
            }, rx: /\bghp_[A-Za-z0-9]{30,}\b/g, shown: "ghp_****", group: 0},
        {label: "API key or secret", name: apiKeyName, rx: CREDENTIAL_ASSIGNMENT, shown: "", group: 1, assignment: true},
        {label: "API key or secret", name: apiKeyName, rx: new RegExp(CREDENTIAL_NAME + "[\"']\\s*[:,]\\s*[\"']([A-Za-z0-9][A-Za-z0-9._+/-]{7,})", "gi"), shown: "", group: 1}
    ];
    // a request header or parameter that holds a credential (App Review JsonToolRule)
    var CREDENTIAL_HEADER = /^(apikey|api[_-]key|authorization|x-api-key|token|secret|password|passwd|bearer|access[_-]?token|client[_-]?secret)$/i;

    /** A value that is not a real credential: a reference, a template placeholder, or filler. */
    function placeholder(v) {
        v = String(v).trim();
        return v === "" || /#[A-Za-z_]\w*\.[^#\n]+#/.test(v) || /\$\{|\{\{/.test(v) ||
                /^(.)\1*$/.test(v) || /^(your[_-]?\w*|changeme|example\w*|placeholder|dummy|sample\w*|test|password|secret|null|undefined)$/i.test(v);
    }

    /**
     * Whether a credential-name match in JavaScript assigns a literal, not code (App Review literalInCode): the value
     * is quoted, or it follows "=" in a URL query.
     */
    function literalInCode(s, start, match) {
        var sep = 0;
        while (sep < match.length && match.charAt(sep) !== "=" && match.charAt(sep) !== ":") {
            sep++;
        }
        var v = sep + 1;
        while (v < match.length && /\s/.test(match.charAt(v))) {
            v++;
        }
        if (v < match.length && (match.charAt(v) === "\"" || match.charAt(v) === "'")) {
            return true;
        }
        var before = start > 0 ? s.charAt(start - 1) : " ";
        return sep < match.length && match.charAt(sep) === "=" && (before === "?" || before === "&");
    }

    function parentOf(data, path) {
        var cur = data;
        for (var i = 0; i < path.length - 1; i++) {
            if (!cur || typeof cur !== "object") {
                return null;
            }
            cur = cur[path[i]];
        }
        return cur && typeof cur === "object" ? cur : null;
    }

    Engine.registerCommon("security.hardcodedSecret", function (data, options, add) {
        scan(data, add, function (value, info, report) {
            var found = {};
            SECRET_PATTERNS.forEach(function (p) {
                var m;
                p.rx.lastIndex = 0;
                while ((m = p.rx.exec(value)) !== null) {
                    var secret = p.group > 0 ? m[p.group] : m[0];
                    if (p.group >= 0 && placeholder(secret)) {
                        continue;
                    }
                    var browser = browserSide(info.key, value, m.index);
                    if (browser && p.assignment && !literalInCode(value, m.index, m[0])) {
                        continue;
                    }
                    var k = p.label + (browser ? "/b" : "");
                    if (found[k]) {
                        continue;
                    }
                    found[k] = true;
                    var what = p.shown ? Engine.t("security.secret.withShown", "{0} ({1})", [p.name(), p.shown]) : p.name();
                    report(browser ? {severity: "error",
                        message: Engine.t("security.hardcodedSecret.browser", "{0}property \"{1}\" has a {2}" +
                                " written into JavaScript that is sent to the browser. Anyone who opens the page can read it.",
                                [ownerName(info.node), info.key, what]),
                        fix: Engine.t("security.hardcodedSecret.browser.fix", "Remove it from the page and make the call that needs it on the server, for example from a process tool. " +
                                "A #sysVariable.NAME# reference does not help here: Joget fills it in before the page is sent. Rotate the exposed value.")}
                        : {severity: "error",
                        message: Engine.t("security.hardcodedSecret", "{0}property \"{1}\" has a {2}" +
                                " typed in as text. Anyone who can see the app design or an export can read it.",
                                [ownerName(info.node), info.key, what]),
                        fix: Engine.t("security.hardcodedSecret.fix", "Store it as a System Variable (Settings) and use #sysVariable.NAME# here, then rotate the exposed value.")});
                }
            });
            // a request header or parameter row {name, value} whose name is a credential and whose value is a literal
            if (info.key === "value" && typeof info.path[info.path.length - 2] === "number") {
                var row = parentOf(data, info.path);
                var name = row && typeof row.name === "string" ? row.name.trim() : "";
                var literal = value.trim().replace(/^(bearer|basic|token)\s+/i, "");
                if (name !== "" && CREDENTIAL_HEADER.test(name) && literal.length >= 8 && !placeholder(literal) &&
                        !/\s/.test(literal) && !found["API key or secret"]) {
                    report({severity: "error",
                        message: Engine.t("security.hardcodedSecret.header", "{0}request header or parameter \"{1}\" holds a credential typed in as text.",
                                [ownerName(info.node), name]),
                        fix: Engine.t("security.hardcodedSecret.header.fix", "Store it as a System Variable (Settings) and use #sysVariable.NAME# as the value, then rotate the exposed value.")});
                }
            }
        }, options);
    });

    // ---- 2 hash variables in SQL --------------------------------------------------------------------------------

    /** Whether position pos of sql sits inside a single-quoted string: an odd number of quotes before it ('' counts twice). */
    function insideSqlQuotes(sql, pos) {
        var inside = false;
        for (var i = 0; i < pos; i++) {
            if (sql.charAt(i) === "'") {
                inside = !inside;
            }
        }
        return inside;
    }

    Engine.registerCommon("security.sqlHashVariable", function (data, options, add) {
        scan(data, add, function (value, info, report) {
            if (foreignCode(data, info)) {
                return;
            }
            if (!sqlText(info.key, value, info.node)) {
                return;
            }
            hashVars(value).forEach(function (h) {
                var source = sourceOf(h.prefix, h.name);
                if (source === "constant" || has(h.formats, "noescape")) {
                    return; // ?noescape is security.noescape's
                }
                var owner = ownerName(info.node), isUrl = source === "url";
                var severity = isUrl ? "error" : "warning";
                if (!has(h.formats, "sql")) {
                    if (insideSqlQuotes(value, h.index)) {
                        // joget 8.2 and 9.2 builds from #2271 escape this by default; older builds do not
                        report({severity: source === "url" ? "warning" : "info",
                            message: Engine.t("security.sqlHashVariable.inQuotes", "{0}SQL in \"{1}\" uses {2} inside quotes without ?sql. Newer builds (8.2 and 9.2 from the default-escaping change) escape it for you; older builds do not, and a quote in the value can change the query.",
                                    [owner, info.key, h.text]),
                            fix: Engine.t("security.sqlHashVariable.inQuotes.fix", "Add ?sql ({0}) so it is safe on every build.",
                                    [h.text.replace(/(\?[^#]*)?#$/, "?sql#")])});
                    } else {
                        report({severity: severity,
                            message: isUrl ? Engine.t("security.sqlHashVariable.outsideQuotes.url", "{0}SQL in \"{1}\" uses {2} outside quotes. No escaping can protect that: a value such as 1 OR 1=1 changes the query. Anyone can set it with a link.",
                                    [owner, info.key, h.text])
                                    : Engine.t("security.sqlHashVariable.outsideQuotes", "{0}SQL in \"{1}\" uses {2} outside quotes. No escaping can protect that: a value such as 1 OR 1=1 changes the query.",
                                    [owner, info.key, h.text]),
                            fix: Engine.t("security.sqlHashVariable.outsideQuotes.fix", "Put the hash variable inside single quotes with ?sql ('{0}'), or pass the value as a statement parameter.",
                                    [h.text.replace(/(\?[^#]*)?#$/, "?sql#")])});
                    }
                } else if (!insideSqlQuotes(value, h.index)) {
                    report({severity: severity,
                        message: isUrl ? Engine.t("security.sqlHashVariable.sqlOutsideQuotes.url", "{0}SQL in \"{1}\" uses {2} outside quotes. ?sql only escapes quotes, so a value such as 1 OR 1=1 still changes the query. Anyone can set it with a link.",
                                [owner, info.key, h.text])
                                : Engine.t("security.sqlHashVariable.sqlOutsideQuotes", "{0}SQL in \"{1}\" uses {2} outside quotes. ?sql only escapes quotes, so a value such as 1 OR 1=1 still changes the query.",
                                [owner, info.key, h.text]),
                        fix: Engine.t("security.sqlHashVariable.sqlOutsideQuotes.fix", "Put the hash variable inside single quotes ('{0}'), or pass the value as a statement parameter.",
                                [h.text])});
                }
            });
        }, options);
    });

    // ---- 3 hash variables in email HTML and browser code --------------------------------------------------------

    // the hash variables a visitor can supply, as HashVarBrowserCodeRule reads them in code
    var BROWSER_HASH_VAR = /#(requestParam|request|form|variable)\.([A-Za-z0-9_.\-\[\]{}]+?)(?:\?([^#'"\s]*))?#/g;
    var EMAIL_HTML_KEYS = ["message", "body", "emailMessage"];

    function holds(formats, context, attribute) {
        if (context === "quoted" || context === "comment") {
            if (has(formats, "url")) {
                return true;
            }
            return has(formats, "javascript") && (!attribute || has(formats, "html"));
        }
        if (context === "bare") {
            return has(formats, "decimal");
        }
        return false;
    }

    /** The message for a visitor-supplied hash variable in JavaScript; one whole sentence per context and source. */
    function browserHashMessage(owner, key, text, context, fromUrl) {
        var args = [owner, key, text];
        if (context === "comment") {
            return fromUrl ? Engine.t("security.htmlHashVariable.js.comment.url", "{0}\"{1}\" puts {2} into JavaScript (in a comment) without ?javascript. Its value comes from the page address, so anyone can set it with a link, and a quote in it can run code in the browser.", args)
                    : Engine.t("security.htmlHashVariable.js.comment", "{0}\"{1}\" puts {2} into JavaScript (in a comment) without ?javascript. Its value comes from saved form or process data, and a quote in it can run code in the browser.", args);
        }
        if (context === "template") {
            return fromUrl ? Engine.t("security.htmlHashVariable.js.template.url", "{0}\"{1}\" puts {2} into JavaScript (in a backtick string) without ?javascript. Its value comes from the page address, so anyone can set it with a link, and a quote in it can run code in the browser.", args)
                    : Engine.t("security.htmlHashVariable.js.template", "{0}\"{1}\" puts {2} into JavaScript (in a backtick string) without ?javascript. Its value comes from saved form or process data, and a quote in it can run code in the browser.", args);
        }
        return fromUrl ? Engine.t("security.htmlHashVariable.js.url", "{0}\"{1}\" puts {2} into JavaScript without ?javascript. Its value comes from the page address, so anyone can set it with a link, and a quote in it can run code in the browser.", args)
                : Engine.t("security.htmlHashVariable.js", "{0}\"{1}\" puts {2} into JavaScript without ?javascript. Its value comes from saved form or process data, and a quote in it can run code in the browser.", args);
    }

    Engine.registerCommon("security.htmlHashVariable", function (data, options, add) {
        scan(data, add, function (value, info, report) {
            if (foreignCode(data, info)) {
                return;
            }
            if (isScriptKey(info.key)) {
                return; // BeanShell runs on the server: security.scriptRisk reads it
            }
            // a) an HTML email message (EmailTool and other plugins with isHtml = "true")
            var props = info.node && info.node.properties;
            if (props && String(props.isHtml).toLowerCase() === "true" && has(EMAIL_HTML_KEYS, info.key) &&
                    info.path[info.path.length - 2] === "properties") {
                hashVars(value).forEach(function (h) {
                    if (sourceOf(h.prefix, h.name) === "constant" || has(h.formats, "noescape") || has(h.formats, "html") ||
                            insideScript(value, h.index)) {
                        return;
                    }
                    report({severity: "warning",
                        message: Engine.t("security.htmlHashVariable.email", "{0}HTML message uses {1} without ?html. The value can add links, images or broken markup to the email.",
                                [ownerName(info.node), h.text]),
                        fix: Engine.t("security.htmlHashVariable.email.fix", "Add ?html ({0}) so the value is shown as text.",
                                [h.text.replace(/(\?[^#]*)?#$/, "?html#")])});
                });
            }
            // b) JavaScript sent to the browser
            codeSpans(info.key, value).forEach(function (span) {
                var m, re = new RegExp(BROWSER_HASH_VAR.source, "g");
                re.lastIndex = span.start;
                while ((m = re.exec(value)) !== null && m.index < span.end) {
                    if (m.index + m[0].length > span.end) {
                        break;
                    }
                    var source = sourceOf(m[1], m[2]);
                    var formats = (m[3] || "").split(";").filter(function (f) {
                        return f !== "";
                    }).map(function (f) {
                        return f.indexOf("decimal") === 0 ? "decimal" : f;
                    });
                    if (source === "constant" || has(formats, "noescape")) {
                        continue;
                    }
                    if (m[1] === "request" && source !== "url") {
                        continue; // other request attributes: not a visitor's input
                    }
                    var context = contextAt(value, span.start, m.index);
                    if (holds(formats, context, span.attribute)) {
                        continue;
                    }
                    report({severity: source === "url" ? "error" : "warning",
                        message: browserHashMessage(ownerName(info.node), info.key, m[0], context, source === "url"),
                        fix: context === "comment" ? Engine.t("security.htmlHashVariable.js.comment.fix", "Delete the commented-out code: a line break or */ in the value ends the comment.")
                                : context === "template" ? Engine.t("security.htmlHashVariable.js.template.fix", "Move the value into a quoted string with ?javascript: no escape protects a backtick string.")
                                : span.attribute ? Engine.t("security.htmlHashVariable.js.attribute.fix", "Put it inside a quoted string with ?javascript;html, e.g. '#requestParam.id?javascript;html#'.")
                                : Engine.t("security.htmlHashVariable.js.fix", "Put it inside a quoted string with ?javascript, e.g. '#requestParam.id?javascript#'.")});
                }
            });
        }, options);
    });

    // ---- 4 ?noescape ---------------------------------------------------------------------------------------------

    Engine.registerCommon("security.noescape", function (data, options, add) {
        scan(data, add, function (value, info, report) {
            if (foreignCode(data, info)) {
                return;
            }
            hashVars(value).forEach(function (h) {
                // combined with an escaping format, ?noescape changes nothing
                if (!has(h.formats, "noescape") || escapes(h.formats)) {
                    return;
                }
                var source = sourceOf(h.prefix, h.name);
                if (source === "constant") {
                    return;
                }
                var args = [ownerName(info.node), info.key, h.text], url = source === "url", fix;
                var message = isSqlKey(info.key)
                        ? (url ? Engine.t("security.noescape.sql.url", "{0}\"{1}\" uses {2}, which turns off Joget's escaping, so a quote in the value can change the query. Anyone can set the value with a link.", args)
                                : Engine.t("security.noescape.sql", "{0}\"{1}\" uses {2}, which turns off Joget's escaping, so a quote in the value can change the query.", args))
                        : isScriptKey(info.key)
                        ? (url ? Engine.t("security.noescape.script.url", "{0}\"{1}\" uses {2}, which turns off Joget's escaping, so a quote in the value can end a string and run code. Anyone can set the value with a link.", args)
                                : Engine.t("security.noescape.script", "{0}\"{1}\" uses {2}, which turns off Joget's escaping, so a quote in the value can end a string and run code.", args))
                        : (url ? Engine.t("security.noescape.page.url", "{0}\"{1}\" uses {2}, which turns off Joget's escaping, so the value can add markup or script to the page. Anyone can set the value with a link.", args)
                                : Engine.t("security.noescape.page", "{0}\"{1}\" uses {2}, which turns off Joget's escaping, so the value can add markup or script to the page.", args));
                fix = isSqlKey(info.key) ? Engine.t("security.noescape.sql.fix", "Use the escape for where the value goes instead (?sql). If ?noescape is needed, note why in the plugin's description.")
                        : isScriptKey(info.key) ? Engine.t("security.noescape.script.fix", "Use the escape for where the value goes instead (?java). If ?noescape is needed, note why in the plugin's description.")
                        : Engine.t("security.noescape.page.fix", "Use the escape for where the value goes instead (?html, ?javascript or ?url). If ?noescape is needed, note why in the plugin's description.");
                report({severity: url ? "error" : "warning", message: message, fix: fix});
            });
        }, options);
    });

    // ---- 5 plain http -------------------------------------------------------------------------------------------

    // plugins that connect somewhere: tools, binders, post-processors, API and web service plugins
    var CONNECTS = /(Tool|Binder|PostProcessor|Api|API|Json|Soap|Rest|WebService|Webservice|Webhook|Http|Connector|Client)/;
    // properties that hold a URI the plugin never connects to (PlainHttpRule NOT_CONNECTIONS, widened by name)
    var NOT_CONNECTION_KEY = /^(uri|soapAction|namespace\w*|xmlns\w*|schema\w*|\w*Namespace)$/i;
    var LOCAL_HOST = /^http:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)(?=[:/?#]|$)/i;

    Engine.registerCommon("security.plainHttp", function (data, options, add) {
        scan(data, add, function (value, info, report) {
            if (foreignCode(data, info)) {
                return;
            }
            var v = value.trim();
            if (!/^http:\/\//i.test(v) || LOCAL_HOST.test(v) || NOT_CONNECTION_KEY.test(String(info.key)) ||
                    isScriptKey(info.key) || !CONNECTS.test(simpleName(info.node))) {
                return;
            }
            report({severity: "warning",
                message: Engine.t("security.plainHttp", "{0}\"{1}\" calls a plain http:// address. The request and the reply travel unencrypted.",
                        [ownerName(info.node), info.key]),
                fix: Engine.t("security.plainHttp.fix", "Use an https:// address.")});
        }, options);
    });

    // ---- 6 risky BeanShell and JavaScript -----------------------------------------------------------------------

    var EXEC = /Runtime\s*\.\s*getRuntime\s*\(\s*\)\s*\.\s*exec\s*\(|\bnew\s+(?:java\.lang\.)?ProcessBuilder\s*\(/;
    var REQUEST_INPUT = /request\s*\.\s*getParameter(?:Values|Map)?\s*\(|#requestParam\.|location\s*\.\s*(search|hash|href)|URLSearchParams|document\s*\.\s*URL\b/;
    var EVAL_CALL = /\b(?:eval|Function)\s*\(([^;\n]*)/g;
    var SQL_STRING_CONCAT = /("[^"\n]*\b(select|insert\s+into|update|delete\s+from)\b[^"\n]*"|'[^'\n]*\b(select|insert\s+into|update|delete\s+from)\b[^'\n]*')\s*\+/i;
    var SCRIPT_HASH_VAR = /#(requestParam|request)\.([A-Za-z0-9_.\-]+?)(?:\?([^#'"\s]*))?#/g;

    /** The statements of code: split on ";" and line ends, enough for a pattern on one statement. */
    function statements(code) {
        return code.split(/;|\n/);
    }

    Engine.registerCommon("security.scriptRisk", function (data, options, add) {
        scan(data, add, function (value, info, report) {
            if (foreignCode(data, info)) {
                return;
            }
            var script = isScriptKey(info.key);
            var browser = codeSpans(info.key, value);
            if (!script && browser.length === 0) {
                return;
            }
            var code = script ? value : browser.map(function (s) {
                return value.substring(s.start, s.end);
            }).join("\n");
            var lang = script ? Engine.t("security.lang.beanshell", "BeanShell script") : Engine.t("security.lang.javascript", "JavaScript");
            if (script && EXEC.test(code)) {
                report({severity: "warning",
                    message: Engine.t("security.scriptRisk.exec", "{0}{1} in \"{2}\" runs operating-system commands (Runtime.exec or ProcessBuilder).",
                            [ownerName(info.node), lang, info.key]),
                    fix: Engine.t("security.scriptRisk.exec.fix", "Remove the command if it is not needed. If it is, never build it from user input, and use a fixed command with fixed arguments.")});
            }
            var m;
            EVAL_CALL.lastIndex = 0;
            while ((m = EVAL_CALL.exec(code)) !== null) {
                if (REQUEST_INPUT.test(m[1])) {
                    report({severity: "error",
                        message: Engine.t("security.scriptRisk.eval", "{0}{1} in \"{2}\" evaluates input from the request as code (found by pattern; check the code).",
                                [ownerName(info.node), lang, info.key]),
                        fix: Engine.t("security.scriptRisk.eval.fix", "Never evaluate request input. Parse the value (JSON.parse, Integer.parseInt) or compare it to a fixed list.")});
                    break;
                }
            }
            if (statements(code).some(function (st) {
                return SQL_STRING_CONCAT.test(st) && /request\s*\.\s*getParameter(?:Values)?\s*\(/.test(st);
            })) {
                report({severity: "error",
                    message: Engine.t("security.scriptRisk.sqlConcat", "{0}{1} in \"{2}\" builds SQL by adding request parameters to the text (found by pattern; check the code).",
                            [ownerName(info.node), lang, info.key]),
                    fix: Engine.t("security.scriptRisk.sqlConcat.fix", "Use a PreparedStatement with ? placeholders and setString for each value.")});
            }
            if (script) {
                SCRIPT_HASH_VAR.lastIndex = 0;
                while ((m = SCRIPT_HASH_VAR.exec(value)) !== null) {
                    if (sourceOf(m[1], m[2]) !== "url") {
                        continue;
                    }
                    var formats = (m[3] || "").split(";");
                    if (has(formats, "noescape")) {
                        continue; // security.noescape's
                    }
                    var context = contextAt(value, 0, m.index);
                    if (context === "bare" && !formats.some(function (f) {
                        return f.indexOf("decimal") === 0;
                    })) {
                        report({severity: "error",
                            message: Engine.t("security.scriptRisk.bare", "{0}BeanShell script in \"{1}\" places {2} directly in the code. Anyone can set it with a link, and the value runs as code.",
                                    [ownerName(info.node), info.key, m[0]]),
                            fix: Engine.t("security.scriptRisk.bare.fix", "Put it inside a quoted string with ?java (\"{0}\"), then convert it, e.g. Integer.parseInt(...).",
                                    [m[0].replace(/(\?[^#]*)?#$/, "?java#")])});
                    } else if (context === "quoted" && !escapes(formatsOf(m[0].slice(1, -1)))) {
                        // any escape chosen by the developer is taken as deliberate
                        report({severity: /^#request/.test(m[0]) ? "warning" : "info",
                            message: Engine.t("security.scriptRisk.quoted", "{0}BeanShell script in \"{1}\" places {2} in a string without ?java. Newer builds (8.2 and 9.2 from the default-escaping change) escape it for you; older builds do not, and a quote in the value can end the string and run code.",
                                    [ownerName(info.node), info.key, m[0]]),
                            fix: Engine.t("security.scriptRisk.quoted.fix", "Add ?java ({0}).",
                                    [m[0].replace(/(\?[^#]*)?#$/, "?java#")])});
                    }
                }
            }
        }, options);
    });

    // the scan loop and script helpers, for the other all-builder rule files (problems-beanshell-rules.js)
    Engine.shared = Object.assign(Engine.shared || {}, {scan: scan, isScriptKey: isScriptKey, ownerName: ownerName});

    return Engine;
}));
