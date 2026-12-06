"use strict";
/*
 * Builds the Configure form of the plugin (Manage Plugins > App Guardrails > Configure) from the rules themselves, so
 * the rule lists in it cannot drift from the rules:  node scripts/properties.js
 * A test checks the file is up to date.
 */
const fs = require("fs");
const path = require("path");

const JS_DIR = path.join(__dirname, "../src/main/resources/resources/js");
const OUT = path.join(__dirname, "../src/main/resources/properties/appGuardrails.json");
const README = path.join(__dirname, "../README.md");
const BUNDLE = "messages/appGuardrailsConfig";
const BUNDLE_FILE = path.join(__dirname, "../src/main/resources/messages/appGuardrailsConfig.properties");
const BUILDERS = ["form", "datalist", "userview", "process", "app", "*"];

/** "id": "what it finds", from the rule tables of the README (a row may name several ids), so a person ticking a rule sees what it does */
function describe() {
    const out = {};
    fs.readFileSync(README, "utf8").split("\n").forEach((line) => {
        const m = /^\|\s*((?:`[a-z]+\.[A-Za-z]+`(?:,\s*)?)+)\s*\|\s*([^|]*?)\s*\|\s*(.*?)\s*\|\s*$/.exec(line);
        if (m) {
            const level = /^\d+$/.test(m[2]) ? "more than " + m[2] : m[2];
            m[1].match(/[a-z]+\.[A-Za-z]+/g).forEach((id) => {
                out[id] = level + " - " + m[3].replace(/`/g, "").replace(/\s+/g, " ");
            });
        }
    });
    return out;
}

const P = "appGuardrails.config.";
const GROUPS = [["form", "Form"], ["datalist", "List"], ["userview", "UI"], ["process", "Process"], ["app", "App"], ["security", "Security"], ["common", "All builders"]];
/** [builder, name, English label]: the limits an administrator can change. The saved property is limit_<builder>_<name>. */
const LIMITS = [
    ["form", "columnCountWarn", "Form: fields in a table for a warning"],
    ["form", "columnCountError", "Form: fields in a table for an error"],
    ["form", "inlineOptionsWarn", "Form: typed-in options before suggesting a binder"],
    ["form", "warnIdentifierLength", "Form: ID or table name length for a warning"],
    ["datalist", "maxVisibleColumns", "List: most visible columns"],
    ["process", "variableCountWarn", "Process: most workflow variables"],
    ["beanshell", "maxLines", "BeanShell: longest script (lines)"],
    ["beanshell", "loopCountLimit", "BeanShell: loop count that counts as long running"],
    ["beanshell", "maxScripts", "BeanShell: most scripts in one form, list, UI or process"],
    ["app", "maxForms", "App: most forms"],
    ["app", "maxLists", "App: most lists"],
    ["app", "maxUserviews", "App: most UIs"],
    ["app", "maxBeanshell", "App: most BeanShell scripts"],
    ["security", "maxIssuesPerRule", "Security: most findings shown per rule"]
];

/** Where the first clause of the README description loses part of the meaning, a hand-written short phrase */
const SHORT = {
    "datalist.missingTarget": "A binder, action, formatter or filter pointing at a form or list that is missing",
    "security.scriptRisk": "Runtime.exec, eval of request input, SQL joined to a request parameter"
};

/** A short phrase for a rule, from its README description: the first clause, cut at a word when it is still long. */
function summary(description) {
    let t = description.replace(/\s+/g, " ").trim();
    t = t.split(/\.\s|;\s|:\s| \(/)[0];
    if (t.length > 80) {
        const cut = t.slice(0, 80);
        const at = Math.max(cut.lastIndexOf(", "), cut.lastIndexOf(" or "), cut.lastIndexOf(" and "), cut.lastIndexOf(" that "), cut.lastIndexOf(" with "));
        t = (at > 30 ? cut.slice(0, at) : cut.replace(/\s+\S*$/, "")).replace(/[,\s]+$/, "");
    }
    return t;
}

function load() {
    const Engine = require(path.join(JS_DIR, "problems-engine.js"));
    fs.readdirSync(JS_DIR).filter((f) => /-rules\.js$/.test(f)).forEach((f) => require(path.join(JS_DIR, f)));
    return Engine;
}

function ruleList() {
    const Engine = load(), text = describe(), all = [];
    BUILDERS.forEach((b) => Engine.ruleIds(b).forEach((id) => all.indexOf(id) < 0 && all.push(id)));
    all.sort();
    const off = [];
    BUILDERS.forEach((b) => ((Engine.defaults[b] || {}).disabledRules || []).forEach((id) => off.push(id)));
    off.sort();
    // "what it finds (level)": a person picks a rule by what it does, so the id is not shown
    const label = (id) => {
        const m = /^(.*?) - (.*)$/.exec(text[id] || "");
        return m ? (SHORT[id] || summary(m[2])) + " (" + m[1] + ")" : id;
    };
    return {Engine, all, off, label};
}

/** The English text of every label of the form, key to text; messages/appGuardrailsConfig.properties is generated from it. */
function bundle() {
    const {Engine, all, label} = ruleList();
    const m = {};
    m[P + "title"] = "Rules";
    m[P + "enabledRules"] = "Switch on";
    m[P + "enabledRules.desc"] = "Rules that are off until you ask for them, because they fire on most apps that ship with Joget.";
    m[P + "disabledRulesPage"] = "Switch off";
    m[P + "disabledRules.desc"] = "Rules to switch off in every builder. A rule that is ticked here and under Switch on stays on.";
    GROUPS.forEach((g) => (m[P + "group." + g[0]] = "Switch off: " + g[1] + " rules"));
    m[P + "limits"] = "Limits";
    m[P + "limits.desc"] = "Leave a field empty to keep the default.";
    LIMITS.forEach((l) => (m[P + "limit." + l[0] + "." + l[1]] = l[2]));
    m[P + "number"] = "Enter a whole number above zero, or leave empty for the default.";
    all.forEach((id) => (m[P + "rule." + id] = label(id)));
    return m;
}

function build() {
    const {Engine, all, off} = ruleList();
    const opts = (ids) => ids.map((id) => ({value: id, label: "@@" + P + "rule." + id + "@@"}));
    const number = (b, name) => ({name: "limit_" + b + "_" + name, label: "@@" + P + "limit." + b + "." + name + "@@", type: "textfield",
        description: "Default: " + Engine.defaults[b][name], regex_validation: "^([1-9][0-9]{0,8})?$", validation_message: "@@" + P + "number@@"});
    return [{
        title: "@@" + P + "enabledRules@@",
        properties: [{name: "enabledRules", label: "@@" + P + "enabledRules@@", description: "@@" + P + "enabledRules.desc@@",
            type: "checkbox", options: opts(off)}]
    }, {
        title: "@@" + P + "disabledRulesPage@@",
        properties: GROUPS.map((g) => ({name: "disabledRules_" + g[0], label: "@@" + P + "group." + g[0] + "@@",
            description: g[0] === "form" ? "@@" + P + "disabledRules.desc@@" : "", type: "checkbox",
            options: opts(all.filter((id) => id.split(".")[0] === g[0]))})).filter((p) => p.options.length)
    }, {
        title: "@@" + P + "limits@@",
        properties: LIMITS.map((l) => number(l[0], l[1]))
    }];
}

/** Pure ASCII like the other bundles: a backslash and every character above 126 as \\uXXXX */
const escape = (v) => v.replace(/\\/g, "\\\\").replace(/[^\x20-\x7e]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

function bundleText() {
    return "# Labels of the Configure form (Manage Plugins > App Guardrails). Generated: node scripts/properties.js\n" +
        Object.entries(bundle()).map(([k, v]) => k + "=" + escape(v)).join("\n") + "\n";
}

if (require.main === module) {
    fs.writeFileSync(OUT, JSON.stringify(build(), null, 4) + "\n");
    fs.writeFileSync(BUNDLE_FILE, bundleText());
    // the console falls back to the server's own language before the base file, so English has a file of its own
    fs.writeFileSync(BUNDLE_FILE.replace(".properties", "_en.properties"), bundleText());
    console.log("wrote " + OUT + " and " + BUNDLE_FILE);
}
module.exports = {SHORT, escape, build, bundle, bundleText, describe, summary, OUT, BUNDLE, BUNDLE_FILE, LIMITS, GROUPS};
