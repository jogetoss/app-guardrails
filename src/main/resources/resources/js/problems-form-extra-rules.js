/*
 * App Guardrails: more rules for the Form Builder, ported from the App Review rules (FileUploadRestrictionsRule,
 * HardcodedDropdownRule, NamingConventionRule, DanglingReferenceRule). Same definition shape as problems-form-rules.js:
 * {className, properties: {id, tableName, loadBinder, storeBinder, ...}, elements: [...]}, each element
 * {className, properties: {id, ...}, elements: [...]}.
 *
 * Property names were read from the core and enterprise plugins (8.2):
 *   FileUpload, ImageUpload           properties.maxSize, properties.fileType
 *   SelectBox, Radio, CheckBox        properties.options [{value, label}], properties.optionsBinder {className, properties}
 *   SubForm, AjaxSubForm, StatusTrail properties.formDefId
 *   FormGrid, AdvancedGrid            properties.formDefId
 *   ListGrid                          properties.formDefId (optional), properties.listId
 *   FormOptionsBinder                 optionsBinder.properties.formDefId
 *   MultirowFormBinder                loadBinder/storeBinder .properties.formDefId
 * The core Grid has no form of its own (its rows go through its load and store binders), so it is not a reference.
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./problems-engine.js"));
    } else {
        factory(root.BuilderProblems);
    }
}(typeof self !== "undefined" ? self : this, function (Engine) {
    "use strict";

    var d = Engine.defaults.form = Engine.defaults.form || {};
    if (d.inlineOptionsWarn === undefined) {
        // an inline option list this long belongs in an options binder
        d.inlineOptionsWarn = 10;
    }

    var UPLOADS = ["org.joget.apps.form.lib.FileUpload", "org.joget.plugin.enterprise.ImageUpload"];
    var CHOICES = ["org.joget.apps.form.lib.SelectBox", "org.joget.apps.form.lib.Radio", "org.joget.apps.form.lib.CheckBox"];
    // core FormRow columns: camelCase by design, and form.builtInColumn already reports them
    var RESERVED = ["id", "dateCreated", "dateModified", "createdBy", "createdByName", "modifiedBy", "modifiedByName"];
    var SNAKE = /^[a-z][a-z0-9_]*$/;
    var HASH_VAR = /#[^#]+#/;

    // Which plugin class names another definition, in which property. Keyed by class, never by property name:
    // formDefId means different things in different plugins.
    var ELEMENT_REFS = {
        "org.joget.apps.form.lib.SubForm": [["formDefId", "forms"]],
        "org.joget.plugin.enterprise.AjaxSubForm": [["formDefId", "forms"]],
        "org.joget.plugin.enterprise.StatusTrail": [["formDefId", "forms"]],
        "org.joget.plugin.enterprise.FormGrid": [["formDefId", "forms"]],
        "org.joget.plugin.enterprise.AdvancedGrid": [["formDefId", "forms"]],
        "org.joget.plugin.enterprise.ListGrid": [["formDefId", "forms"], ["listId", "datalists"]]
    };
    var BINDER_REFS = {
        "org.joget.apps.form.lib.FormOptionsBinder": [["formDefId", "forms"]],
        "org.joget.plugin.enterprise.MultirowFormBinder": [["formDefId", "forms"]]
    };
    function kindWord(group) {
        return group === "forms" ? Engine.t("common.kind.form", "form") : Engine.t("common.kind.list", "list");
    }

    function str(v) {
        return v === undefined || v === null ? "" : String(v).trim();
    }

    function props(node) {
        return node && node.properties && typeof node.properties === "object" ? node.properties : {};
    }

    function binderClass(b) {
        return b && typeof b === "object" ? str(b.className) : "";
    }

    function mark(entry, extra) {
        var issue = {elementId: entry.id, path: entry.path, occurrence: entry.occurrence};
        Object.keys(extra).forEach(function (k) {
            issue[k] = extra[k];
        });
        return issue;
    }

    function optionCount(p) {
        return Array.isArray(p.options) ? p.options.length : 0;
    }

    // 10 a file upload with neither a size limit nor a file-type allowlist (either one set is a deliberate choice)
    Engine.register("form", "form.uploadUnrestricted", function (data, o, add) {
        Engine.walk(data).forEach(function (e) {
            if (UPLOADS.indexOf(e.className) < 0) {
                return;
            }
            var p = props(e.node);
            if (str(p.maxSize) === "" && str(p.fileType) === "") {
                add(mark(e, {severity: "warning",
                    message: Engine.t("form.uploadUnrestricted", "The upload field \"{0}\" accepts files of any size and any type.", [e.id]),
                    fix: Engine.t("form.uploadUnrestricted.fix", "Set a Maximum File Size (for example 10240 KB) or a File Type list (for example .pdf;.docx;.jpg;.png).")}));
            }
        });
    });

    // 11 a long inline option list with no options binder (a binder with inline fallback options is fine)
    Engine.register("form", "form.inlineOptionsNoBinder", function (data, o, add) {
        Engine.walk(data).forEach(function (e) {
            if (CHOICES.indexOf(e.className) < 0) {
                return;
            }
            var p = props(e.node), n = optionCount(p);
            if (binderClass(p.optionsBinder) === "" && n >= o.inlineOptionsWarn) {
                add(mark(e, {severity: "info",
                    message: Engine.t("form.inlineOptionsNoBinder", "The field \"{0}\" has {1} options typed into the form. They must be edited in every form that repeats them.", [e.id, n]),
                    fix: Engine.t("form.inlineOptionsNoBinder.fix", "Keep the options in a reference form and load them with an Options Binder.")}));
            }
        });
    });

    // 12 a choice field with nothing to choose
    Engine.register("form", "form.noOptions", function (data, o, add) {
        Engine.walk(data).forEach(function (e) {
            if (CHOICES.indexOf(e.className) < 0) {
                return;
            }
            var p = props(e.node);
            if (binderClass(p.optionsBinder) === "" && optionCount(p) === 0) {
                add(mark(e, {severity: "warning",
                    message: Engine.t("form.noOptions", "The field \"{0}\" has no options and no options binder, so it shows nothing to choose.", [e.id || e.simpleName]),
                    fix: Engine.t("form.noOptions.fix", "Add options, or choose an Options Binder.")}));
            }
        });
    });

    // 13 table name and field ids not in snake_case (info only: the app works, it is a convention)
    Engine.register("form", "form.namingConvention", function (data, o, add) {
        var table = str(props(data).tableName);
        if (table !== "" && !SNAKE.test(table)) {
            add({severity: "info", elementId: "", path: [],
                message: Engine.t("form.namingConvention.table", "The table name \"{0}\" is not snake_case (lowercase words joined by underscores). Databases treat table-name case differently, so mixed case can break on another server.", [table]),
                fix: Engine.t("form.namingConvention.table.fix", "Use lowercase letters, digits and underscores, for example \"{0}\". Renaming a table does not move its data.", [snake(table)])});
        }
        Engine.walk(data).forEach(function (e) {
            // sections and columns hold no data; ids with spaces, dots or hyphens are already form.badIdCharacters
            if (e.id === "" || /\.(Section|Column)$/.test(e.className) || RESERVED.indexOf(e.id) >= 0 || !/^[0-9a-zA-Z_]+$/.test(e.id)) {
                return;
            }
            if (!SNAKE.test(e.id)) {
                add(mark(e, {severity: "info",
                    message: Engine.t("form.namingConvention", "The ID \"{0}\" is not snake_case (lowercase words joined by underscores). Hash variables, scripts and reports refer to it by exact case.", [e.id]),
                    fix: Engine.t("form.namingConvention.fix", "Use \"{0}\" if nothing refers to this field yet. Renaming a field does not move its data.", [snake(e.id)])}));
            }
        });
    });

    function snake(s) {
        return String(s).replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
    }

    // 14 a subform, grid or binder that names a form or list that is not in the app
    Engine.register("form", "form.missingTarget", function (data, o, add, ctx) {
        var lookup = ctx && ctx.lookup;
        if (!lookup) {
            return;
        }
        var check = function (refs, p, entry, what) {
            (refs || []).forEach(function (r) {
                var v = str(p[r[0]]), known = lookup[r[1]];
                // blank is "not configured yet", a hash variable is only known when the form runs
                if (v === "" || HASH_VAR.test(v) || !known || typeof known !== "object" || (Object.prototype.hasOwnProperty.call(known, v) && known[v])) {
                    return;
                }
                var kind = kindWord(r[1]);
                add({severity: "error", elementId: entry ? entry.id : "", path: entry ? entry.path : [],
                    occurrence: entry ? entry.occurrence : 0,
                    message: Engine.t("form.missingTarget", "{0} uses the {1} \"{2}\", which is not in this app. It fails when the form opens.", [what, kind, v]),
                    fix: Engine.t("form.missingTarget.fix", "Choose an existing {0}, or create the {0} \"{1}\".", [kind, v])});
            });
        };
        var binders = function (p, entry, owner) {
            ["optionsBinder", "loadBinder", "storeBinder"].forEach(function (slot) {
                var b = p[slot];
                var refs = BINDER_REFS[binderClass(b)];
                if (refs) {
                    check(refs, props(b), entry, slot === "optionsBinder" ? Engine.t("form.missingTarget.what.optionsBinder", "{0}'s options binder", [owner])
                        : slot === "loadBinder" ? Engine.t("form.missingTarget.what.loadBinder", "{0}'s load binder", [owner])
                            : Engine.t("form.missingTarget.what.storeBinder", "{0}'s store binder", [owner]));
                }
            });
        };
        binders(props(data), null, Engine.t("form.missingTarget.what.form", "The form"));
        Engine.walk(data).forEach(function (e) {
            var p = props(e.node), name = Engine.t("form.missingTarget.what.element", "The {0} \"{1}\"", [e.simpleName, e.id]);
            check(ELEMENT_REFS[e.className], p, e, name);
            binders(p, e, name);
        });
    });

    return Engine;
}));
