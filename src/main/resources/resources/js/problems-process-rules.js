/*
 * App Guardrails: rules for the Process Builder (builder "process"). They run on CustomBuilder.data, which in the
 * Process Builder is the whole package, not the process on the canvas. Checked against jw-community 8.2-SNAPSHOT
 * (AppUtil.getXpdlAndMappingJsonObj builds it; pbuilder.js generateProcessData reads it and updateXpdl, the
 * "beforeUpdate" callback, writes the canvas back into it before every CustomBuilder.update):
 *
 *   {
 *     xpdl: {Package: {                         the package.xpdl as XML-to-JSON (underscore-java U.xmlToJson):
 *       "-Id", "-Name",                         attributes are "-Name" keys, element text is a string or "#text",
 *       Participants: {Participant: [...]},     and an element that occurs once is an object, not an array
 *       WorkflowProcesses: {WorkflowProcess: [{
 *         "-Id", "-Name",
 *         DataFields: {DataField: [{"-Id"}]},  the workflow variables
 *         FormalParameters: {FormalParameter: [{"-Id", "-Mode"}]},
 *         Activities: {Activity: [{
 *           "-Id", "-Name", Performer: "<participant id>",
 *           Route: {} | Implementation: {No: {}} | {Tool: {"-Id"}} | {SubFlow: {"-Id": "<process id>"}},
 *           Deadline: {...} or [...], ExtendedAttributes: {ExtendedAttribute: [{"-Name", "-Value"}]}
 *         }]},
 *         Transitions: {Transition: [{"-Id", "-From", "-To", Condition: {"-Type", "#text"}}]},
 *         ExtendedAttributes: {ExtendedAttribute: [...]}   JaWE_GRAPH_WORKFLOW_PARTICIPANT_ORDER lists the lanes
 *       }]}
 *     }},
 *     participants:    {"<process>::<participant>": {type, value, properties}}   type user, group, department, hod,
 *                      requester*, workflowVariable ("var,type" in value), plugin (class in value), role;
 *                      "<process>::processStartWhiteList" is who may start the process
 *     activityForms:   {"<process>::<activity>": {type: "SINGLE"|"EXTERNAL", formId, formUrl, ...}};
 *                      "<process>::runProcess" is the start form
 *     activityPlugins: {"<process>::<activity>": {className, properties}}   tools, route decision plugins and
 *                      form modifiers; a tool with several plugins is className org.joget.apps.app.lib.MultiTools
 *   }
 *
 * An activity's kind follows pbuilder.js: Route = route, Implementation.Tool = tool, Implementation.SubFlow = subflow,
 * anything else = a human task. A blank participant mapping is deleted by the builder, so a missing key is unmapped.
 *
 * Issues: elementId is the activity, participant or transition id (the canvas's data-cbuilder-id), or the process id
 * for a finding about the whole process. processId names the process the issue is in; the canvas shows one process at
 * a time, so only issues with the current process's id can be selected there. path is the key path into
 * CustomBuilder.data, e.g. ["xpdl", "Package", "WorkflowProcesses", "WorkflowProcess", 0, "Activities", "Activity", 3]
 * (an index appears only where the JSON holds an array) or ["activityPlugins", "process1::tool1"]. occurrence counts
 * elements with that id in the same process, in document order.
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./problems-engine.js"));
    } else {
        factory(root.BuilderProblems);
    }
}(typeof self !== "undefined" ? self : this, function (Engine) {
    "use strict";

    Engine.defaults.process = Engine.defaults.process || {};
    // more workflow variables than this in one process is reported (App Review uses 20)
    if (Engine.defaults.process.variableCountWarn === undefined) {
        Engine.defaults.process.variableCountWarn = 20;
    }

    var MULTI_TOOLS = "org.joget.apps.app.lib.MultiTools";
    var VARIABLE_REF = /#variable\.([A-Za-z0-9_]+)(?:\?[^#]*)?#/g;
    var HAS = Object.prototype.hasOwnProperty;

    function str(v) {
        if (v && typeof v === "object" && typeof v["#text"] === "string") {
            v = v["#text"];
        }
        return v === undefined || v === null || typeof v === "object" ? "" : String(v).trim();
    }

    function isObj(v) {
        return !!v && typeof v === "object" && !Array.isArray(v);
    }

    /** obj[key] as a list of {node, path}, whether the JSON holds one object or an array of them. */
    function list(obj, key, path) {
        var v = isObj(obj) ? obj[key] : undefined, p = path.concat(key);
        if (Array.isArray(v)) {
            return v.map(function (x, i) {
                return {node: x, path: p.concat(i)};
            }).filter(function (e) {
                return isObj(e.node);
            });
        }
        return isObj(v) ? [{node: v, path: p}] : [];
    }

    function mapOf(data, key) {
        return isObj(data[key]) ? data[key] : {};
    }

    function kindOf(act) {
        if (act.Route !== undefined) {
            return "route";
        }
        var impl = isObj(act.Implementation) ? act.Implementation : {};
        if (impl.Tool !== undefined) {
            return "tool";
        }
        if (impl.SubFlow !== undefined) {
            return "subflow";
        }
        return "activity";
    }

    /** The package in a normalised form, or null when the data holds no XPDL. */
    function model(data) {
        var xpdl = isObj(data.xpdl) ? data.xpdl : null, key = null;
        if (!xpdl) {
            return null;
        }
        if (isObj(xpdl.Package)) {
            key = "Package";
        } else if (isObj(xpdl["xpdl:Package"])) {
            key = "xpdl:Package";
        } else {
            return null;
        }
        var pkg = xpdl[key], pkgPath = ["xpdl", key];
        var participants = {};
        list(pkg.Participants, "Participant", pkgPath.concat("Participants")).forEach(function (e) {
            var id = str(e.node["-Id"]);
            if (id !== "" && !participants[id]) {
                participants[id] = {id: id, name: str(e.node["-Name"]), path: e.path};
            }
        });
        var processes = list(pkg.WorkflowProcesses, "WorkflowProcess", pkgPath.concat("WorkflowProcesses")).map(function (e) {
            var p = e.node, seen = {};
            var proc = {id: str(p["-Id"]), name: str(p["-Name"]), node: p, path: e.path, variables: [], parameters: []};
            list(p.DataFields, "DataField", e.path.concat("DataFields")).forEach(function (d) {
                var id = str(d.node["-Id"]);
                if (id !== "") {
                    proc.variables.push(id);
                }
            });
            list(p.FormalParameters, "FormalParameter", e.path.concat("FormalParameters")).forEach(function (d) {
                var id = str(d.node["-Id"]);
                if (id !== "") {
                    proc.parameters.push(id);
                }
            });
            proc.activities = list(p.Activities, "Activity", e.path.concat("Activities")).map(function (a) {
                var id = str(a.node["-Id"]), occ = 0;
                if (id !== "") {
                    occ = seen[id] || 0;
                    seen[id] = occ + 1;
                }
                return {id: id, name: str(a.node["-Name"]) || id, kind: kindOf(a.node), performer: str(a.node.Performer),
                    node: a.node, path: a.path, occurrence: occ};
            });
            proc.transitions = list(p.Transitions, "Transition", e.path.concat("Transitions")).map(function (t) {
                return {id: str(t.node["-Id"]), from: str(t.node["-From"]), node: t.node, path: t.path, occurrence: 0};
            });
            return proc;
        }).filter(function (proc) {
            return proc.id !== "";
        });
        return {participants: participants, processes: processes};
    }

    function label(proc) {
        return proc.name && proc.name !== proc.id ? proc.name + " (" + proc.id + ")" : proc.id;
    }

    function issueAt(proc, entry, extra) {
        var issue = {elementId: entry.id, path: entry.path, occurrence: entry.occurrence || 0, processId: proc.id};
        Object.keys(extra).forEach(function (k) {
            issue[k] = extra[k];
        });
        return issue;
    }

    /** Participant id to the first human task it performs, in document order: the lanes that are assigned work. */
    function humanLanes(proc) {
        var lanes = {}, order = [];
        proc.activities.forEach(function (a) {
            if (a.kind === "activity" && a.performer !== "" && !lanes[a.performer]) {
                lanes[a.performer] = a;
                order.push(a.performer);
            }
        });
        return {byId: lanes, order: order};
    }

    function participantEntry(m, proc, id) {
        var p = m.participants[id];
        return {id: id, path: p ? p.path : proc.path, occurrence: 0, name: p && p.name ? p.name : id};
    }

    // 1 a human task with no form, or a form that is gone: Joget shows its default form, which lists every workflow
    // variable as an editable field and saves what is typed
    Engine.register("process", "process.unmappedHumanTask", function (data, o, add, ctx) {
        var m = model(data), forms = mapOf(data, "activityForms");
        var known = ctx && ctx.lookup && isObj(ctx.lookup.forms) ? ctx.lookup.forms : null;
        if (!m) {
            return;
        }
        m.processes.forEach(function (proc) {
            proc.activities.forEach(function (a) {
                if (a.kind !== "activity" || a.id === "") {
                    return;
                }
                var f = forms[proc.id + "::" + a.id], formId = isObj(f) ? str(f.formId) : "";
                var external = isObj(f) && str(f.type).toUpperCase() === "EXTERNAL" && str(f.formUrl) !== "";
                if (formId !== "") {
                    // a missing form is the same default form at runtime, but only the lookup can tell
                    if (!known || formId.indexOf("#") >= 0 || (HAS.call(known, formId) && known[formId])) {
                        return;
                    }
                    add(issueAt(proc, a, {severity: "warning",
                        message: Engine.t("process.unmappedForm.missing", "The activity \"{0}\" in {1} is mapped to the form \"{2}\"" +
                                ", which is not in this app. Joget shows a default form instead, with every workflow variable as an editable field.",
                                [a.name, label(proc), formId]),
                        fix: Engine.t("process.unmappedForm.missing.fix", "Map an existing form to the activity.")}));
                } else if (!external) {
                    add(issueAt(proc, a, {severity: "warning",
                        message: Engine.t("process.unmappedForm.none", "The activity \"{0}\" in {1} has no form. Joget shows a default form instead, " +
                                "with every workflow variable as an editable field, and the step can be completed without its data or validation.",
                                [a.name, label(proc)]),
                        fix: Engine.t("process.unmappedForm.none.fix", "Map a form to the activity in its Mapping tab.")}));
                }
            });
        });
    });

    // 2 a tool with no plugin: it completes at once, reports success and does nothing
    Engine.register("process", "process.unmappedTool", function (data, o, add) {
        var m = model(data), plugins = mapOf(data, "activityPlugins");
        if (!m) {
            return;
        }
        m.processes.forEach(function (proc) {
            proc.activities.forEach(function (a) {
                if (a.kind !== "tool" || a.id === "") {
                    return;
                }
                var p = plugins[proc.id + "::" + a.id], cls = isObj(p) ? str(p.className) : "";
                var tools = isObj(p) && isObj(p.properties) ? p.properties.tools : undefined;
                if (cls !== "" && !(cls === MULTI_TOOLS && Array.isArray(tools) && tools.length === 0)) {
                    return;
                }
                add(issueAt(proc, a, {severity: "warning",
                    message: Engine.t("process.unmappedTool", "The tool \"{0}\" in {1} has no plugin, so it does nothing: the process moves on as if it had run, with no error.",
                            [a.name, label(proc)]),
                    fix: Engine.t("process.unmappedTool.fix", "Add a plugin in the tool's Mapping tab, or delete the tool.")}));
            });
        });
    });

    // 3 a lane that is given human tasks but mapped to nobody: Joget assigns its tasks to whoever finished the step
    // before, which can be the person whose work the step checks. Lanes holding only tools or routes are not checked.
    Engine.register("process", "process.unmappedParticipant", function (data, o, add) {
        var m = model(data), maps = mapOf(data, "participants");
        if (!m) {
            return;
        }
        m.processes.forEach(function (proc) {
            var lanes = humanLanes(proc);
            lanes.order.forEach(function (pid) {
                var map = maps[proc.id + "::" + pid];
                if (isObj(map) && str(map.type) !== "") {
                    return;
                }
                var e = participantEntry(m, proc, pid);
                add(issueAt(proc, e, {severity: "warning",
                    message: Engine.t("process.unmappedParticipant", "The participant \"{0}\" in {1} performs \"{2}" +
                            "\" but is mapped to nobody, so Joget gives its tasks to whoever completed the previous step.",
                            [e.name, label(proc), lanes.byId[pid].name]),
                    fix: Engine.t("process.unmappedParticipant.fix", "Map the participant to a group, department or role in its Mapping tab.")}));
            });
        });
    });

    // 4 a lane with human tasks mapped to one named user
    Engine.register("process", "process.hardcodedParticipant", function (data, o, add) {
        var m = model(data), maps = mapOf(data, "participants");
        if (!m) {
            return;
        }
        m.processes.forEach(function (proc) {
            humanLanes(proc).order.forEach(function (pid) {
                var map = maps[proc.id + "::" + pid];
                if (!isObj(map) || str(map.type) !== "user") {
                    return;
                }
                var e = participantEntry(m, proc, pid);
                add(issueAt(proc, e, {severity: "info",
                    message: Engine.t("process.hardcodedParticipant", "The participant \"{0}\" in {1} is mapped to named users ({2}" +
                            "), so the process needs editing when they change role or leave.",
                            [e.name, label(proc), str(map.value)]),
                    fix: Engine.t("process.hardcodedParticipant.fix", "Map the participant to a group or department instead.")}));
            });
        });
    });

    // 5 no deadline anywhere in a package that has human tasks: a stalled task is never escalated
    Engine.register("process", "process.missingDeadline", function (data, o, add) {
        var m = model(data);
        if (!m) {
            return;
        }
        var human = false, deadline = false;
        m.processes.forEach(function (proc) {
            proc.activities.forEach(function (a) {
                human = human || a.kind === "activity";
                deadline = deadline || (a.node.Deadline !== undefined && a.node.Deadline !== null && a.node.Deadline !== "");
            });
        });
        if (human && !deadline) {
            add({severity: "info", elementId: "", path: [],
                message: Engine.t("process.missingDeadline", "No activity in any process has a deadline, so a task that nobody acts on waits forever."),
                fix: Engine.t("process.missingDeadline.fix", "Add a deadline, with a reminder or escalation, to the activities that must not stall.")});
        }
    });

    // 6 #variable.x# where no process in the package declares x: it is empty at runtime. The set is the union of every
    // process's variables and parameters, since a sub-process may declare what its caller uses.
    Engine.register("process", "process.undeclaredVariable", function (data, o, add) {
        var m = model(data);
        if (!m) {
            return;
        }
        var declared = {}, byId = {}, reported = {};
        m.processes.forEach(function (proc) {
            byId[proc.id] = proc;
            proc.variables.concat(proc.parameters).forEach(function (v) {
                declared[v] = true;
            });
        });
        var report = function (name, proc, site) {
            // once per variable and element: an activity's XPDL and its mapping are one element on the canvas
            var k = name + "\u0000" + proc.id + "\u0000" + site.id;
            if (HAS.call(declared, name) || reported[k]) {
                return;
            }
            reported[k] = true;
            add(issueAt(proc, site, {severity: "warning",
                message: Engine.t("process.undeclaredVariable", "The workflow variable \"{0}\" is used {1} in {2}" +
                        ", but no process declares it, so it is always empty.", [name, site.where, label(proc)]),
                fix: Engine.t("process.undeclaredVariable.fix", "Add \"{0}\" to the process's Workflow Variables, or correct the name.", [name])}));
        };
        var scan = function (value, proc, site) {
            Engine.walkStrings(value, function (s) {
                var r;
                VARIABLE_REF.lastIndex = 0;
                while ((r = VARIABLE_REF.exec(s)) !== null) {
                    report(r[1], proc, site);
                }
            });
        };
        m.processes.forEach(function (proc) {
            proc.activities.forEach(function (a) {
                scan(a.node, proc, {id: a.id, path: a.path, occurrence: a.occurrence, where: Engine.t("process.undeclaredVariable.where.activity", "by \"{0}\"", [a.name])});
            });
            proc.transitions.forEach(function (t) {
                scan(t.node, proc, {id: t.id, path: t.path, occurrence: 0, where: Engine.t("process.undeclaredVariable.where.transition", "on the transition from \"{0}\"", [t.from])});
            });
        });
        // the mappings, for processes still in the package (the builder keeps no others, but imported data may)
        var target = function (proc, sub) {
            var act = proc.activities.filter(function (a) {
                return a.id === sub;
            })[0];
            return act ? {id: act.id, occurrence: act.occurrence, name: act.name} : null;
        };
        ["activityPlugins", "activityForms", "participants"].forEach(function (mapKey) {
            var maps = mapOf(data, mapKey);
            Object.keys(maps).forEach(function (key) {
                var at = key.indexOf("::"), proc = at > 0 ? byId[key.substring(0, at)] : null;
                if (!proc || !isObj(maps[key])) {
                    return;
                }
                var sub = key.substring(at + 2), site;
                if (mapKey === "participants") {
                    site = sub === "processStartWhiteList"
                            ? {id: proc.id, occurrence: 0, where: Engine.t("process.undeclaredVariable.where.start", "by who may start the process")}
                            : {id: sub, occurrence: 0, where: Engine.t("process.undeclaredVariable.where.participant", "by the mapping of the participant \"{0}\"", [participantEntry(m, proc, sub).name])};
                } else if (sub === "runProcess") {
                    site = {id: proc.id, occurrence: 0, where: Engine.t("process.undeclaredVariable.where.run", "by the start of the process")};
                } else {
                    var act = target(proc, sub);
                    site = {id: act ? act.id : sub, occurrence: act ? act.occurrence : 0, where: Engine.t("process.undeclaredVariable.where.mapping", "by the mapping of \"{0}\"", [act ? act.name : sub])};
                }
                site.path = [mapKey, key];
                scan(maps[key], proc, site);
                if (mapKey === "participants" && str(maps[key].type) === "workflowVariable") {
                    var name = str(maps[key].value).split(",")[0].trim();
                    if (name !== "") {
                        report(name, proc, site);
                    }
                }
            });
        });
    });

    // 7 a sub-process step naming a process that is not in the package: a case reaching it cannot continue
    Engine.register("process", "process.missingSubProcess", function (data, o, add) {
        var m = model(data);
        if (!m) {
            return;
        }
        var ids = {};
        m.processes.forEach(function (proc) {
            ids[proc.id] = true;
        });
        m.processes.forEach(function (proc) {
            proc.activities.forEach(function (a) {
                if (a.kind !== "subflow") {
                    return;
                }
                var target = str(a.node.Implementation.SubFlow && a.node.Implementation.SubFlow["-Id"]);
                // blank is "not set yet"; a "#" is resolved at runtime
                if (target === "" || target.indexOf("#") >= 0 || HAS.call(ids, target)) {
                    return;
                }
                add(issueAt(proc, a, {severity: "error",
                    message: Engine.t("process.missingSubProcess", "The sub-process step \"{0}\" in {1} starts the process \"{2}" +
                            "\", which is not in this app, so a case that reaches it stops there.", [a.name, label(proc), target]),
                    fix: Engine.t("process.missingSubProcess.fix", "Set the sub-process ID to an existing process ID; the ID is typed by hand, so check it for typos.")}));
            });
        });
    });

    // 8 a process with many workflow variables: usually form data kept in the process
    Engine.register("process", "process.tooManyVariables", function (data, o, add) {
        var m = model(data), max = o.variableCountWarn;
        if (!m || typeof max !== "number") {
            return;
        }
        m.processes.forEach(function (proc) {
            if (proc.variables.length > max) {
                add(issueAt(proc, {id: proc.id, path: proc.path.concat("DataFields"), occurrence: 0}, {severity: "info",
                    message: Engine.t("process.tooManyVariables", "{0} has {1} workflow variables; the check starts above {2}.",
                            [label(proc), proc.variables.length, max]),
                    fix: Engine.t("process.tooManyVariables.fix", "Keep only the variables used for routing and assignment; keep the rest in forms.")}));
            }
        });
    });

    // 9 a lane still named "Participant 1": the builder names every new lane so. The id is not checked, because the
    // builder always generates it (<process>_participantN) whatever the lane is called.
    Engine.register("process", "process.genericParticipant", function (data, o, add) {
        var m = model(data);
        if (!m) {
            return;
        }
        m.processes.forEach(function (proc) {
            var used = {};
            proc.activities.forEach(function (a) {
                if (a.performer !== "" && !used[a.performer]) {
                    used[a.performer] = true;
                    var e = participantEntry(m, proc, a.performer);
                    if (/^participant\s*\d*$/i.test(e.name)) {
                        add(issueAt(proc, e, {severity: "info",
                            message: Engine.t("process.genericParticipant", "The participant \"{0}\" in {1} still has its default name.", [e.name, label(proc)]),
                            fix: Engine.t("process.genericParticipant.fix", "Rename it after the role it stands for, such as \"Approver\".")}));
                    }
                }
            });
        });
    });

    return Engine;
}));
