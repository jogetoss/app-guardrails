"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const Engine = require("../../main/resources/resources/js/problems-engine.js");
const M = require("../../../scripts/messages.js");

const placeholders = (s) => (s.match(/\{\d+\}/g) || []).sort().join(",");
const files = () => fs.readdirSync(M.MSG_DIR).filter((f) => /^appGuardrails_.+\.properties$/.test(f));

test("t returns the built-in English, a translation when there is one, and fills the placeholders", () => {
    Engine.setMessages({});
    assert.strictEqual(Engine.t("k", "Hello {0}, {1}", ["a", 2]), "Hello a, 2");
    assert.strictEqual(Engine.t("k", "no args {0}"), "no args {0}");
    assert.strictEqual(Engine.t("k", "Hello {0} {2}", ["a"]), "Hello a {2}");
    Engine.setMessages({k: "Bonjour {0}"});
    assert.strictEqual(Engine.t("k", "Hello {0}", ["x"]), "Bonjour x");
    assert.strictEqual(Engine.t("other", "Hello"), "Hello");
    Engine.setMessages({k: ""});
    assert.strictEqual(Engine.t("k", "The "), "", "an empty translation is honoured");
    Engine.setMessages({});
    assert.strictEqual(Engine.t("k", "cost $& {0}", ["$1"]), "cost $& $1", "replacement text is not interpreted");
    Engine.setMessages(null);
    assert.strictEqual(Engine.t("k", "Hello"), "Hello");
});

test("every Engine.t call can be read, and a key never has two English texts", () => {
    const seen = {};
    M.scan().forEach((c) => {
        assert.ok(/^[a-zA-Z][\w.]*$/.test(c.key), "bad key " + c.key + " at " + c.file + ":" + c.line);
        assert.ok(seen[c.key] === undefined || seen[c.key] === c.english, "key " + c.key + " has two English texts");
        seen[c.key] = c.english;
    });
    assert.ok(Object.keys(seen).length > 100);
});

test("no user-visible English is left outside Engine.t in the rule files", () => {
    fs.readdirSync(M.JS_DIR).filter((f) => /-rules\.js$/.test(f)).forEach((f) => {
        fs.readFileSync(path.join(M.JS_DIR, f), "utf8").split("\n").forEach((line, i) => {
            assert.ok(!/\b(message|fix):\s*"/.test(line), f + ":" + (i + 1) + " message or fix is not translatable");
        });
    });
});

test("the base properties file matches the calls (regenerate with node scripts/messages.js)", () => {
    const base = M.parseProperties(path.join(M.MSG_DIR, M.BASE + ".properties")), want = {};
    M.scan().forEach((c) => {
        want[c.key] = c.english;
    });
    assert.deepStrictEqual(base, want);
});

test("every translation file only has known keys, keeps the placeholders and is not empty (only a prefix such as \"The \" may be)", () => {
    const base = M.parseProperties(path.join(M.MSG_DIR, M.BASE + ".properties"));
    files().forEach((f) => {
        const tr = M.parseProperties(path.join(M.MSG_DIR, f));
        Object.keys(tr).forEach((k) => {
            assert.ok(k in base, f + ": unknown key " + k);
            assert.ok(tr[k].trim() !== "" || /\s$/.test(base[k]), f + ": empty " + k);
            assert.strictEqual(placeholders(tr[k]), placeholders(base[k]), f + ": placeholders differ in " + k);
        });
        assert.deepStrictEqual(Object.keys(base).filter((k) => !(k in tr)), [], f + ": untranslated keys");
    });
});

test("translation files are plain ASCII with \\u escapes, so they read the same under Java 8 and 9+", () => {
    files().concat([M.BASE + ".properties"]).forEach((f) => {
        assert.ok(!/[^\x00-\x7f]/.test(fs.readFileSync(path.join(M.MSG_DIR, f), "utf8")), f + " has raw non-ASCII");
    });
});
