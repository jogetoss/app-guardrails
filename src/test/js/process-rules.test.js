"use strict";
const test = require("node:test");
const assert = require("node:assert");
const Engine = require("../../main/resources/resources/js/problems-engine.js");
require("../../main/resources/resources/js/problems-process-rules.js");

// Shaped like the Process Builder's CustomBuilder.data (AppUtil.getXpdlAndMappingJsonObj + U.xmlToJson, 8.2-SNAPSHOT):
// attributes are "-Name" keys, and an element that occurs once is an object rather than a one-item array.
const ext = (name, value) => ({"-Name": name, "-Value": value, "-self-closing": "true"});
const human = (id, performer, extra) => Object.assign({"-Id": id, "-Name": "Task " + id,
    Implementation: {No: {"-self-closing": "true"}}, Performer: performer,
    ExtendedAttributes: {ExtendedAttribute: [ext("JaWE_GRAPH_PARTICIPANT_ID", performer), ext("JaWE_GRAPH_OFFSET", "100,40")]}}, extra || {});
const tool = (id, performer) => ({"-Id": id, "-Name": "Tool " + id,
    Implementation: {Tool: {"-Id": "default_application", "-self-closing": "true"}}, Performer: performer});
const route = (id, performer) => ({"-Id": id, "-Name": "Route " + id, Route: {"-self-closing": "true"}, Performer: performer});
const subflow = (id, performer, target) => ({"-Id": id, "-Name": "Sub " + id,
    Implementation: {SubFlow: {"-Id": target, "-Execution": "SYNCHR", ActualParameters: {}}}, Performer: performer});
const DEADLINE = {"-Execution": "ASYNCHR", DeadlineCondition: "var d=new java.util.Date(); d.setTime(ACTIVITY_ACTIVATED_TIME.getTime()+(1*3600000)); d;", ExceptionName: "deadline1"};
const proc = (id, activities, opts) => {
    opts = opts || {};
    return {"-Id": id, "-Name": opts.name || "Process " + id,
        ProcessHeader: {"-DurationUnit": "h"},
        DataFields: {DataField: (opts.variables || ["status"]).map((v) => ({"-Id": v, "-IsArray": "FALSE", DataType: {BasicType: {"-Type": "STRING"}}}))},
        Activities: activities.length === 1 ? {Activity: activities[0]} : {Activity: activities},
        Transitions: {Transition: opts.transitions || []},
        ExtendedAttributes: {ExtendedAttribute: [ext("JaWE_GRAPH_WORKFLOW_PARTICIPANT_ORDER", "requester;approver;system")]}};
};
const participants = [
    {"-Id": "requester", "-Name": "Requester", ParticipantType: {"-Type": "ROLE"}},
    {"-Id": "approver", "-Name": "Approver", ParticipantType: {"-Type": "ROLE"}},
    {"-Id": "system", "-Name": "System", ParticipantType: {"-Type": "SYSTEM"}}];
const pkg = (processes, maps) => ({
    xpdl: {Package: {"-Id": "leaveApp", "-Name": "Leave", PackageHeader: {XPDLVersion: "1.0"},
        Participants: {Participant: participants},
        WorkflowProcesses: {WorkflowProcess: processes.length === 1 ? processes[0] : processes}}},
    participants: Object.assign({}, maps && maps.participants),
    activityForms: Object.assign({}, maps && maps.activityForms),
    activityPlugins: Object.assign({}, maps && maps.activityPlugins)
});
const cleanMaps = () => ({
    participants: {"leave::requester": {type: "requester", value: "", properties: {}},
        "leave::approver": {type: "group", value: "managers", properties: {}},
        "leave::processStartWhiteList": {type: "role", value: "loggedInUser", properties: {}}},
    activityForms: {"leave::submit": {type: "SINGLE", formId: "leave_form", disableSaveAsDraft: false, autoContinue: false},
        "leave::approve": {type: "SINGLE", formId: "approval_form", disableSaveAsDraft: false, autoContinue: false}},
    activityPlugins: {"leave::notify": {className: "org.joget.apps.app.lib.EmailTool", properties: {toSpecific: "#variable.status#"}}}
});
const cleanPkg = () => pkg([proc("leave", [human("submit", "requester"), human("approve", "approver", {Deadline: DEADLINE}),
    route("decide", "approver"), tool("notify", "system")],
{transitions: [{"-Id": "t1", "-From": "decide", "-To": "notify", Condition: {"-Type": "CONDITION", "#text": "status=='#variable.status#'"}}]})], cleanMaps());
const LOOKUP = {forms: {leave_form: true, approval_form: true}, datalists: {}, userviews: {}, processes: {leave: true}};
const run = (data, lookup) => Engine.check("process", data, null, {palette: null, lookup: lookup === undefined ? LOOKUP : lookup});
const only = (issues, id) => issues.filter((i) => i.ruleId === id);

// the opt-in rules are switched on here so they are tested
Engine.configure({process: {enabledRules: ["process.missingDeadline"]}});

test("a clean package has no issues", () => {
    assert.deepStrictEqual(run(cleanPkg()), []);
    assert.deepStrictEqual(run(cleanPkg(), null), []);
});

test("1 human task with no form, a blank form, or (with the lookup) a form that is gone", () => {
    const d = cleanPkg();
    delete d.activityForms["leave::submit"];
    d.activityForms["leave::approve"].formId = "";
    let issues = only(run(d), "process.unmappedHumanTask");
    assert.deepStrictEqual(issues.map((i) => [i.elementId, i.processId, i.severity]), [["submit", "leave", "warning"], ["approve", "leave", "warning"]]);
    assert.deepStrictEqual(issues[0].path, ["xpdl", "Package", "WorkflowProcesses", "WorkflowProcess", "Activities", "Activity", 0]);
    const gone = cleanPkg();
    gone.activityForms["leave::submit"].formId = "old_form";
    assert.deepStrictEqual(only(run(gone), "process.unmappedHumanTask").map((i) => i.elementId), ["submit"]);
    assert.deepStrictEqual(only(run(gone, null), "process.unmappedHumanTask"), []);
    assert.deepStrictEqual(only(run(gone, {forms: null}), "process.unmappedHumanTask"), []);
});

test("1 an external form counts only with type EXTERNAL and a URL; tools and routes need no form", () => {
    const d = cleanPkg();
    d.activityForms["leave::submit"] = {type: "EXTERNAL", formUrl: "https://example.com/f", formIFrameStyle: ""};
    d.activityForms["leave::approve"] = {type: "SINGLE", formUrl: "https://example.com/f"};
    assert.deepStrictEqual(only(run(d), "process.unmappedHumanTask").map((i) => i.elementId), ["approve"]);
});

test("2 tool with no plugin, a blank class or an empty MultiTools", () => {
    for (const p of [undefined, {className: "", properties: {}}, {className: "org.joget.apps.app.lib.MultiTools", properties: {tools: []}}]) {
        const d = cleanPkg();
        if (p === undefined) {
            delete d.activityPlugins["leave::notify"];
        } else {
            d.activityPlugins["leave::notify"] = p;
        }
        const issues = only(run(d), "process.unmappedTool");
        assert.deepStrictEqual(issues.map((i) => [i.elementId, i.severity]), [["notify", "warning"]]);
    }
    const multi = cleanPkg();
    multi.activityPlugins["leave::notify"] = {className: "org.joget.apps.app.lib.MultiTools", properties: {tools: [{className: "x", properties: {}}]}};
    assert.deepStrictEqual(only(run(multi), "process.unmappedTool"), []);
});

test("3 unmapped participant: only lanes given human tasks, keyed process::participant", () => {
    const d = cleanPkg();
    delete d.participants["leave::approver"];
    const issues = only(run(d), "process.unmappedParticipant");
    assert.deepStrictEqual(issues.map((i) => [i.elementId, i.severity]), [["approver", "warning"]]);
    assert.deepStrictEqual(issues[0].path, ["xpdl", "Package", "Participants", "Participant", 1]);
    // "system" holds only a tool and has no mapping: not reported
    assert.ok(!only(run(cleanPkg()), "process.unmappedParticipant").length);
    // a mapping for another process does not count
    d.participants["other::approver"] = {type: "group", value: "managers"};
    assert.strictEqual(only(run(d), "process.unmappedParticipant").length, 1);
});

test("4 hardcoded participant: a user mapping on a lane with human tasks, as info", () => {
    const d = cleanPkg();
    d.participants["leave::approver"] = {type: "user", value: "clark", properties: {}};
    d.participants["leave::system"] = {type: "user", value: "admin", properties: {}};
    const issues = only(run(d), "process.hardcodedParticipant");
    assert.deepStrictEqual(issues.map((i) => [i.elementId, i.severity]), [["approver", "info"]]);
    assert.ok(issues[0].message.includes("clark"));
});

test("5 missing deadline: one info for the package when no activity has one", () => {
    const d = cleanPkg();
    const acts = d.xpdl.Package.WorkflowProcesses.WorkflowProcess.Activities.Activity;
    delete acts[1].Deadline;
    const issues = only(run(d), "process.missingDeadline");
    assert.deepStrictEqual(issues.map((i) => [i.elementId, i.severity]), [["", "info"]]);
    // a package of tools only has nothing to stall
    const tools = pkg([proc("auto", [tool("t1", "system"), tool("t2", "system")])], {activityPlugins: {"auto::t1": {className: "x"}, "auto::t2": {className: "x"}}});
    assert.deepStrictEqual(only(run(tools), "process.missingDeadline"), []);
    // a deadline as an array is found too
    acts[1].Deadline = [DEADLINE, DEADLINE];
    assert.deepStrictEqual(only(run(d), "process.missingDeadline"), []);
});

test("6 undeclared variable in an activity, a transition, a tool mapping and a participant mapping", () => {
    const d = cleanPkg();
    const p = d.xpdl.Package.WorkflowProcesses.WorkflowProcess;
    p.Activities.Activity[0].ExtendedAttributes.ExtendedAttribute.push(ext("note", "#variable.notes#"));
    p.Transitions.Transition[0].Condition["#text"] = "x=='#variable.decision#'";
    d.activityPlugins["leave::notify"].properties.toSpecific = "#variable.mailTo?html#";
    d.participants["leave::approver"] = {type: "workflowVariable", value: "approverVar,requester", properties: {}};
    const issues = only(run(d), "process.undeclaredVariable");
    assert.deepStrictEqual(issues.map((i) => [i.elementId, i.message.match(/"([^"]+)"/)[1]]),
        [["submit", "notes"], ["t1", "decision"], ["notify", "mailTo"], ["approver", "approverVar"]]);
    assert.deepStrictEqual(issues[2].path, ["activityPlugins", "leave::notify"]);
    assert.ok(issues.every((i) => i.severity === "warning" && i.processId === "leave"));
});

test("6 undeclared variable: declared in any process (a sub-process) or as a parameter is fine; stale mappings are skipped", () => {
    const d = pkg([
        proc("main", [human("a", "requester"), subflow("call", "requester", "child")], {variables: ["status"]}),
        Object.assign(proc("child", [human("b", "approver")], {variables: ["childVar"]}), {FormalParameters: {FormalParameter: {"-Id": "param1", "-Mode": "IN"}}})
    ], {activityPlugins: {"main::a": {className: "Modifier", properties: {x: "#variable.childVar# #variable.param1#"}},
        "deleted::a": {className: "X", properties: {x: "#variable.nope#"}}}});
    assert.deepStrictEqual(only(run(d), "process.undeclaredVariable"), []);
});

test("6 one issue per variable and element, even when its XPDL and its mapping both use it", () => {
    const d = cleanPkg();
    d.xpdl.Package.WorkflowProcesses.WorkflowProcess.Activities.Activity[3].ExtendedAttributes = {ExtendedAttribute: ext("x", "#variable.zz#")};
    d.activityPlugins["leave::notify"].properties.toSpecific = "#variable.zz# #variable.zz#";
    assert.strictEqual(only(run(d), "process.undeclaredVariable").length, 1);
});

test("7 missing sub-process: a SubFlow id not in the package; blank and hash values skipped", () => {
    const d = pkg([proc("main", [human("a", "requester"), subflow("s1", "requester", "chlid"), subflow("s2", "requester", ""),
        subflow("s3", "requester", "#envVariable.p#"), subflow("s4", "requester", "child")]), proc("child", [human("b", "approver")])]);
    const issues = only(run(d), "process.missingSubProcess");
    assert.deepStrictEqual(issues.map((i) => [i.elementId, i.processId, i.severity]), [["s1", "main", "error"]]);
    assert.deepStrictEqual(issues[0].path, ["xpdl", "Package", "WorkflowProcesses", "WorkflowProcess", 0, "Activities", "Activity", 1]);
});

test("8 too many variables: above the threshold, which can be changed", () => {
    const vars = (n) => Array.from({length: n}, (_, i) => "v" + i);
    const at = (n) => pkg([proc("leave", [tool("notify", "system")], {variables: vars(n)})], {activityPlugins: {"leave::notify": {className: "x"}}});
    assert.deepStrictEqual(only(run(at(20)), "process.tooManyVariables"), []);
    const issues = only(run(at(21)), "process.tooManyVariables");
    assert.deepStrictEqual(issues.map((i) => [i.elementId, i.severity]), [["leave", "info"]]);
    const custom = Object.assign({}, Engine.optionsFor("process"), {variableCountWarn: 5});
    assert.strictEqual(only(Engine.check("process", at(6), custom, {lookup: null}), "process.tooManyVariables").length, 1);
    assert.strictEqual(Engine.defaults.process.variableCountWarn, 20);
});

test("9 generic participant: a used lane still named Participant N, whatever its generated id", () => {
    const d = cleanPkg();
    participants.push({"-Id": "leave_participant4", "-Name": "Participant 4"}, {"-Id": "leave_participant5", "-Name": "Reviewer"});
    try {
        const acts = d.xpdl.Package.WorkflowProcesses.WorkflowProcess.Activities.Activity;
        acts.push(route("r2", "leave_participant4"), route("r3", "leave_participant5"));
        const issues = only(run(d), "process.genericParticipant");
        assert.deepStrictEqual(issues.map((i) => [i.elementId, i.severity]), [["leave_participant4", "info"]]);
    } finally {
        participants.splice(3, 2);
    }
});

test("only the processes' own ids count for occurrence; a single process and single activity parse", () => {
    const d = pkg([proc("p", [human("only", "requester")])], {participants: {"p::requester": {type: "group", value: "g"}},
        activityForms: {"p::only": {type: "SINGLE", formId: "leave_form"}}});
    d.xpdl.Package.WorkflowProcesses.WorkflowProcess.Activities.Activity.Deadline = DEADLINE;
    assert.deepStrictEqual(run(d), []);
});

test("the namespaced key and #text values parse too", () => {
    const d = cleanPkg();
    d.xpdl = {"xpdl:Package": d.xpdl.Package};
    const acts = d.xpdl["xpdl:Package"].WorkflowProcesses.WorkflowProcess.Activities.Activity;
    acts[1].Performer = {"#text": "approver"};
    delete d.participants["leave::approver"];
    assert.deepStrictEqual(only(run(d), "process.unmappedParticipant").map((i) => i.elementId), ["approver"]);
});

test("odd input does not throw or report a crashed rule", () => {
    const empty = pkg([proc("p", [])]);
    empty.xpdl.Package.WorkflowProcesses.WorkflowProcess.Activities = "";
    empty.xpdl.Package.WorkflowProcesses.WorkflowProcess.Transitions = "";
    for (const d of [{}, {xpdl: null}, {xpdl: {Package: "x"}}, {xpdl: {Package: {WorkflowProcesses: {WorkflowProcess: [null, 5, {"-Id": "p", Activities: {Activity: [null, {Implementation: {SubFlow: ""}}]}}]}}}, participants: "x"}, empty]) {
        const issues = run(d);
        assert.ok(!issues.some((i) => i.message.includes("could not run")), JSON.stringify(issues));
    }
});
