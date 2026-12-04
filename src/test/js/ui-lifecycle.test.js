"use strict";
// problems-ui.js run in a sandbox with a stub jQuery: the lifecycle, not the pixels
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function sandbox(overrides, keepRemove) {
    const log = {removed: 0, scheduled: 0};
    // a jQuery stand-in: every method exists, returns itself, and nothing matches
    const chain = () => new Proxy(function () {}, {
        get: (t, k) => k === "length" ? 0 : k === "attr" ? () => undefined : () => chain(),
        apply: () => chain()
    });
    const $ = Object.assign(() => chain(), {ajax: () => ({done() { return this; }, fail() { return this; }, always() { return this; }})});
    const original = {updates: 0, loads: 0};
    const CustomBuilder = Object.assign({
        builderType: "form", data: {}, appId: "a", appVersion: "1", contextPath: "",
        update() { original.updates++; }, loadJson() { original.loads++; }
    }, overrides || {});
    const observers = [];
    class FakeObserver {
        constructor(cb) { this.cb = cb; this.watching = null; this.disconnected = false; observers.push(this); }
        observe(el, opts) { this.watching = el; this.opts = opts; }
        disconnect() { this.disconnected = true; }
    }
    const timers = [];
    const ctx = {$, CustomBuilder, BuilderProblems: {check: () => []}, document: {}, window: {location: {hash: ""}},
        setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout() {}, MutationObserver: FakeObserver};
    ctx.observers = observers;
    ctx.timers = timers;
    ctx.ProcessBuilder = {currentProcessData: {properties: {id: "p1"}}};
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../../main/resources/resources/js/problems-ui.js"), "utf8") + "\nthis.UI = BuilderProblemsUI;", ctx);
    if (!keepRemove) {
        ctx.UI.remove = () => { log.removed++; };
    }
    ctx.UI.schedule = () => { log.scheduled++; };
    return {ctx, UI: ctx.UI, CB: CustomBuilder, original, log};
}

test("update and loadJson are wrapped once, and still run the original", () => {
    const s = sandbox();
    s.UI.hook();
    const first = [s.CB.update, s.CB.loadJson];
    s.UI.hook();
    assert.strictEqual(s.CB.update, first[0]);
    assert.strictEqual(s.CB.loadJson, first[1]);
    s.CB.update();
    s.CB.loadJson({}, false); // undo and redo go through loadJson, not update
    assert.deepStrictEqual([s.original.updates, s.original.loads], [1, 1]);
    assert.strictEqual(s.log.scheduled, 2, "both ways of changing the definition schedule a refresh");
});

test("a builder type we do not cover removes the button; one we do cover keeps it", () => {
    const s = sandbox();
    s.CB.builderType = "custom";
    s.UI.changed();
    assert.strictEqual(s.log.removed, 1);
    ["form", "datalist", "userview", "process"].forEach((t) => {
        s.CB.builderType = t;
        s.UI.changed();
        assert.strictEqual(s.UI.builder, t);
    });
    assert.strictEqual(s.log.removed, 1);
});

test("an empty {} definition is not loaded, so nothing is reported on it", () => {
    const s = sandbox();
    assert.strictEqual(s.UI.loaded(), false);
    s.CB.data = null;
    assert.strictEqual(s.UI.loaded(), false);
    s.CB.data = {properties: {id: "f"}};
    assert.strictEqual(s.UI.loaded(), true);
    s.CB.data = {};
    assert.strictEqual(s.UI.compute().length, 0);
});

test("the badge counts errors and warnings, not suggestions", () => {
    const s = sandbox();
    const list = [{severity: "error"}, {severity: "warning"}, {severity: "info"}, {severity: "info"}];
    assert.strictEqual(s.UI.actionable(list).length, 2);
});

test("a process issue of another process has no element on this canvas", () => {
    const s = sandbox();
    s.CB.Builder = {frameBody: {find: () => { throw new Error("must not search the canvas"); }}};
    assert.strictEqual(s.UI.find({elementId: "activity1", processId: "p2"}).length, 0);
    assert.strictEqual(s.UI.currentProcess(), "p1");
    s.ctx.ProcessBuilder = {};
    assert.strictEqual(s.UI.currentProcess(), null);
});

const fakeEl = () => ({length: 1, attrs: {}, attr(k, v) { if (v === undefined) return this.attrs[k]; this.attrs[k] = v; return this; }});
const fakeCanvas = (s) => {
    const head = {styles: 0, found: false, find() { return {length: this.found ? 1 : 0}; }, append() { this.found = true; this.styles++; }};
    const body = [{name: "body"}];
    body.find = () => ({removeAttr() {}});
    s.CB.Builder = {frameBody: body, frameHead: head};
    return {head, body};
};

test("refresh and toggle on a builder we do not cover remove the button instead of running rules", () => {
    const s = sandbox();
    s.ctx.$ = () => ({length: 1, remove() {}, off() { return this; }});
    s.CB.builderType = "custom";
    let ran = 0;
    s.ctx.BuilderProblems.check = () => { ran++; return []; };
    s.UI.refresh();
    s.UI.toggle();
    assert.strictEqual(s.log.removed, 2);
    assert.strictEqual(ran, 0);
});

test("marking: the canvas style goes into the frame once, errors stay marked over warnings, other-process issues are skipped", () => {
    const s = sandbox();
    const c = fakeCanvas(s), a = fakeEl();
    c.body.find = () => ({removeAttr() { a.attrs = {}; }});
    s.UI.index = () => ({});
    s.UI.find = (p) => p.processId === "p2" ? {length: 0} : a;
    s.UI.mark([{elementId: "x", severity: "error"}, {elementId: "x", severity: "warning"}, {elementId: "y", severity: "warning", processId: "p2"}]);
    assert.strictEqual(a.attrs["data-bp-problem"], "error", "a later warning does not replace an error");
    s.UI.mark([{elementId: "x", severity: "warning"}]);
    assert.strictEqual(c.head.styles, 1);
    assert.strictEqual(a.attrs["data-bp-problem"], "warning", "the second pass starts clean, so a lone warning shows");
    s.UI.mark([{elementId: "x", severity: "warning"}, {elementId: "x", severity: "error"}]);
    assert.strictEqual(a.attrs["data-bp-problem"], "error");
});

test("the canvas is watched once per body; a new canvas gets a new observer and the old one is let go", () => {
    const s = sandbox();
    const c1 = fakeCanvas(s);
    s.UI.watchCanvas();
    s.UI.watchCanvas();
    assert.strictEqual(s.ctx.observers.length, 1);
    assert.strictEqual(s.ctx.observers[0].watching, c1.body[0]);
    assert.deepStrictEqual([s.ctx.observers[0].opts.childList, s.ctx.observers[0].opts.subtree, !!s.ctx.observers[0].opts.attributes], [true, true, false],
        "children only: marking sets an attribute and must not trigger itself");
    fakeCanvas(s);
    s.UI.watchCanvas();
    assert.strictEqual(s.ctx.observers.length, 2);
    assert.strictEqual(s.ctx.observers[0].disconnected, true);
    // a change in the canvas marks again, without recomputing
    let marked = 0;
    s.UI.mark = () => { marked++; };
    s.ctx.observers[1].cb();
    s.ctx.timers.forEach((fn) => fn());
    assert.strictEqual(marked, 1);
});

test("clicking an issue of another process opens that process first", () => {
    const s = sandbox();
    s.UI.show({elementId: "activity1", processId: "p2"});
    assert.strictEqual(s.ctx.window.location.hash, "p2");
});

test("DX 9 process canvas: the id the canvas knows is selected (lane and pool prefixes); an unknown id selects nothing", () => {
    const s = sandbox();
    s.UI.builder = "process";
    s.UI.find = () => ({length: 0});
    const picked = [], known = {activity1: 1, laneID_lane1: 1, poolID_p1: 1};
    s.ctx.ProcessBuilder = {currentProcessData: {properties: {id: "p1"}}, lf: {getModelById: (id) => known[id] ? {id} : undefined},
        selectElementById: (id) => picked.push(id)};
    s.UI.show({elementId: "activity1", processId: "p1", ruleId: "process.unmappedTool"});
    s.UI.show({elementId: "lane1", processId: "p1", ruleId: "process.unmappedParticipant"});
    s.UI.show({elementId: "p1", processId: "p1", ruleId: "process.tooManyVariables"});
    s.UI.show({elementId: "nothing", processId: "p1", ruleId: "process.unmappedTool"});
    assert.deepStrictEqual(picked, ["activity1", "laneID_lane1", "poolID_p1"], "the unknown id is not passed on");
});

test("DX 9: an issue of another process sets preSelect (with the lane prefix for a participant) and switches by hash, no timer", () => {
    const s = sandbox();
    s.ctx.ProcessBuilder = {currentProcessData: {properties: {id: "p1"}}, selectElementById() {}, lf: {}};
    s.UI.show({elementId: "lane2", processId: "p2", ruleId: "process.genericParticipant"});
    assert.strictEqual(s.ctx.ProcessBuilder.preSelect, "laneID_lane2");
    assert.strictEqual(s.ctx.window.location.hash, "p2");
    assert.strictEqual(s.ctx.timers.length, 0);
    s.UI.show({elementId: "activity9", processId: "p3", ruleId: "process.unmappedTool"});
    assert.strictEqual(s.ctx.ProcessBuilder.preSelect, "activity9");
});

test("a second load of the file lets go of the first copy's observer", () => {
    const s = sandbox({}, true);
    fakeCanvas(s);
    s.UI.watchCanvas();
    const o = s.ctx.observers[0];
    const src = require("fs").readFileSync(require("path").join(__dirname, "../../main/resources/resources/js/problems-ui.js"), "utf8");
    require("vm").runInContext(src, s.ctx);
    assert.strictEqual(o.disconnected, true);
});

test("removing the button lets go of the canvas observer and the hashchange handler", () => {
    const s = sandbox({}, true);
    fakeCanvas(s);
    s.UI.watchCanvas();
    const o = s.ctx.observers[0];
    assert.strictEqual(o.disconnected, false);
    s.UI.remove();
    assert.strictEqual(o.disconnected, true);
    s.UI.watchCanvas();
    assert.strictEqual(s.ctx.observers.length, 2, "after a remove the next canvas is watched afresh");
});

test("DX 8.2: an issue of another process switches by hash and selects once the canvas has drawn it", () => {
    const s = sandbox();
    s.ctx.ProcessBuilder = {currentProcessData: {properties: {id: "p1"}}};
    s.UI.show({elementId: "activity1", processId: "p2", ruleId: "process.unmappedTool"});
    assert.strictEqual(s.ctx.window.location.hash, "p2");
    assert.strictEqual(s.ctx.timers.length, 1);
    assert.strictEqual(s.ctx.ProcessBuilder.preSelect, undefined);
});

test("init on a builder switch forgets the previous builder: lookup, list, timers, and drops answers still on their way", () => {
    const s = sandbox();
    s.UI.schedule = () => {};
    const calls = [];
    s.ctx.$.ajax = () => { const o = {done(f) { o.f = f; return o; }, fail() { return o; }, always(f) { calls.push(f); return o; }}; return o; };
    s.UI.lookup = {forms: {old: true}};
    s.UI.list = [{ruleId: "x"}];
    s.UI.init("datalist");
    assert.strictEqual(s.UI.lookup, null, "the previous builder's lookup is gone");
    assert.strictEqual(JSON.stringify(s.UI.list), "[]");
    const gen = s.UI.gen;
    // an answer for the old builder arrives after another switch
    s.UI.init("form");
    assert.ok(s.UI.gen > gen);
    calls.splice(0, 3).forEach((f) => f());
    assert.strictEqual(s.UI.lookup, null, "a late answer from the previous switch is dropped");
    calls.forEach((f) => f());
    assert.deepStrictEqual(Object.keys(s.UI.lookup || {}).sort(), ["datalists", "forms", "processes", "userviews"], "the current answer is used");
});

test("a changed app in the same page refetches the lookup once; a failed lookup is not retried on every edit", () => {
    const s = sandbox();
    s.UI.schedule = () => {};
    let loads = 0;
    s.UI.loadLookup = () => { loads++; };
    s.UI.loadOverview = () => {};
    s.UI.ensureButton = () => {};
    s.UI.covered = () => true;
    s.UI.appSeen = "a/1";
    s.UI.changed();
    s.UI.changed();
    assert.strictEqual(loads, 0, "same app: nothing fetched");
    s.CB.appId = "b";
    s.UI.lookup = {forms: {}};
    s.UI.changed();
    s.UI.changed();
    assert.strictEqual(loads, 1, "other app: fetched once, old lookup dropped");
    assert.strictEqual(s.UI.lookup, null);
});

test("an old lookup answer neither frees the busy flag of the current request nor lands after the app changed", () => {
    const s = sandbox();
    s.UI.schedule = () => {};
    const calls = [];
    let started = 0;
    s.ctx.$.ajax = () => { started++; const o = {done() { return o; }, fail() { return o; }, always(f) { calls.push(f); return o; }}; return o; };
    s.UI.init("form");
    s.UI.init("form");
    assert.strictEqual(started, 6, "one batch per init");
    calls.splice(0, 3).forEach((f) => f());
    s.UI.loadLookup();
    assert.strictEqual(started, 6, "the stale answer did not free the flag, so no duplicate batch");
    // the app changes while the current batch is on its way
    s.CB.appId = "other";
    calls.forEach((f) => f());
    assert.strictEqual(s.UI.lookup, null, "an answer for the old app is dropped");
});

test("init trusts the builder that is showing, not the type its template captured", () => {
    const s = sandbox();
    s.UI.schedule = () => {};
    s.ctx.$.ajax = () => { const o = {done() { return o; }, fail() { return o; }, always() { return o; }}; return o; };
    s.CB.builderType = "app";
    s.UI.init("form");
    assert.strictEqual(s.UI.builder, "app");
});

test("the builder types are the same in the template and in the UI, and every one has a name for whole-definition rows", () => {
    const fs = require("fs"), path = require("path");
    const ftl = fs.readFileSync(path.join(__dirname, "../../main/resources/templates/AppGuardrails.ftl"), "utf8");
    const listed = JSON.parse(/if \(!rulesOnly && (\[[^\]]*\])\.indexOf\(type\) < 0\)/.exec(ftl)[1]);
    const s = sandbox();
    assert.strictEqual(JSON.stringify(listed.slice().sort()), JSON.stringify(s.UI.TYPES.slice().sort()));
    s.ctx.BuilderProblems.t = (key, english) => english;
    s.UI.TYPES.forEach((t) => assert.notStrictEqual(s.UI.whole(t), "", t));
    // the page address names the builder before the console has set its type
    assert.match(ftl, /\\\/cbuilder\\\/\(api\|agent\|code\|theme\|report\)\\\/design/);
});

test("API Builder: an issue for an element that was never drawn (a missing plugin) opens nothing and does not throw", () => {
    const s = sandbox();
    s.UI.builder = "api";
    const opened = [];
    s.ctx.ApiBuilder = {showProperties: (el) => opened.push(el)};
    s.ctx.document.getElementById = () => null;
    s.UI.show({elementId: "gone", ruleId: "common.missingPlugin"});
    assert.strictEqual(opened.length, 0);
});
