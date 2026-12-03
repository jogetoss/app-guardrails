/*
 * App Guardrails: rules for the List Builder. Ported in part from the App Review rules (DatalistColumnCountRule,
 * TextFieldFilterRule, JdbcBinderSqlRule's SELECT * and unbounded checks, DanglingReferenceRule).
 *
 * The definition (CustomBuilder.data in the List Builder, parsed at runtime by JsonUtil.parseElementFromJsonObject):
 *   {id, name, description, pageSize, order, orderBy, ...,
 *    binder:     {className, properties: {formDefId | sql | ...}}            className "" until one is chosen
 *    columns:    [data column    {id, name, label, hidden: "true"|"false", sortable, filterable, width,
 *                                 action: {className, properties}, format: {className, properties}, permission_rules}
 *                 display column {id, className, properties: {id, label, hidden, ...}}]   told apart by a top-level className
 *    rowActions: [{id, className, properties: {label, hidden, ...}}]
 *    actions:    [{id, className, properties: {...}}]
 *    filters:    [{id, name, label, filterParamName, operator, hidden,
 *                  type: {className, properties: {filterSelection, optionsBinder: {className, properties}, ...}}}]
 *    template:   {className, properties}}
 * The builder gives every item an id with a type prefix (column_, rowAction_, action_, filter_), which is also the
 * data-cbuilder-id the canvas selects by.
 *
 * Issues on an item: elementId = the item's id; path = [arrayName, index], e.g. ["filters", 2]; occurrence = which item
 * with that id it is, counting columns, rowActions, actions, then filters. Issues on the whole list have path [].
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./problems-engine.js"));
    } else {
        factory(root.BuilderProblems);
    }
}(typeof self !== "undefined" ? self : this, function (Engine) {
    "use strict";

    var d = Engine.defaults.datalist = Engine.defaults.datalist || {};
    if (d.maxVisibleColumns === undefined) {
        // more visible columns than this are hard to read and slow to render, especially on mobile
        d.maxVisibleColumns = 12;
    }

    var ARRAYS = ["columns", "rowActions", "actions", "filters"];
    var HASH_VAR = /#[^#]+#/;
    var FORM_ROW_BINDERS = ["org.joget.apps.datalist.lib.FormRowDataListBinder", "org.joget.plugin.enterprise.AdvancedFormRowDataListBinder"];
    var TEXT_FILTER = "TextFieldDataListFilterType";

    // Which plugin class names another definition, in which property (keyed by class, never by property name)
    var REFS = {
        "org.joget.apps.datalist.lib.FormRowDataListBinder": [["formDefId", "forms"]],
        "org.joget.plugin.enterprise.AdvancedFormRowDataListBinder": [["formDefId", "forms"]],
        "org.joget.apps.datalist.lib.FormRowDeleteDataListAction": [["formDefId", "forms"]],
        "org.joget.apps.datalist.lib.ImageFormatter": [["formDefId", "forms"]],
        "org.joget.plugin.enterprise.NestedDatalistFormatter": [["listId", "datalists"]],
        "org.joget.apps.form.lib.FormOptionsBinder": [["formDefId", "forms"]]
    };
    function kindWord(group) {
        return group === "forms" ? Engine.t("common.kind.form", "form")
            : group === "datalists" ? Engine.t("common.kind.list", "list") : Engine.t("common.kind.ui", "UI");
    }

    function str(v) {
        return v === undefined || v === null ? "" : String(v).trim();
    }

    function obj(v) {
        return v && typeof v === "object" && !Array.isArray(v) ? v : {};
    }

    function simple(cls) {
        cls = str(cls);
        return cls.substring(cls.lastIndexOf(".") + 1);
    }

    function binderClass(data) {
        return str(obj(data.binder).className);
    }

    /** Every item in columns, rowActions, actions and filters: {node, array, index, id, occurrence, path}. */
    // a list that uses a template (cards, say) keeps its items under the template's placeholder keys: column_title,
    // rowAction_card, and so on, each holding one item or an array of them
    var TEMPLATE_KEY = /^(column|rowAction|action)_/;

    function templateKeys(data) {
        return Object.keys(data).filter(function (k) {
            var v = data[k];
            return TEMPLATE_KEY.test(k) && v && typeof v === "object" && (!Array.isArray(v) || v.length > 0);
        });
    }

    function items(data) {
        var list = [], seen = {};
        ARRAYS.concat(templateKeys(data)).forEach(function (key) {
            var arr = data[key];
            if (arr && typeof arr === "object" && !Array.isArray(arr)) {
                arr = [arr];
            }
            if (!Array.isArray(arr)) {
                return;
            }
            arr.forEach(function (node, i) {
                if (!node || typeof node !== "object") {
                    return;
                }
                var id = str(node.id) || str(obj(node.properties).id);
                var e = {node: node, array: key, index: i, id: id, path: [key, i], occurrence: 0};
                if (id !== "") {
                    e.occurrence = seen[id] || 0;
                    seen[id] = e.occurrence + 1;
                }
                list.push(e);
            });
        });
        return list;
    }

    function of(arrayName) {
        return function (e) {
            return e.array === arrayName || (arrayName === "columns" && /^column_/.test(e.array));
        };
    }

    function mark(e, extra) {
        var issue = {elementId: e.id, path: e.path, occurrence: e.occurrence};
        Object.keys(extra).forEach(function (k) {
            issue[k] = extra[k];
        });
        return issue;
    }

    function columnName(e) {
        var n = e.node;
        return str(n.label) || str(obj(n.properties).label) || str(n.name) || e.id;
    }

    function isHidden(col) {
        // a data column keeps "hidden" at the top level, a display column under its properties
        var h = col.className ? obj(col.properties).hidden : col.hidden;
        return str(h).toLowerCase() === "true";
    }

    // 1 no binder: the list has no data source
    Engine.register("datalist", "datalist.noBinder", function (data, o, add) {
        if (binderClass(data) === "") {
            add({severity: "warning", elementId: "", path: [],
                message: Engine.t("datalist.noBinder", "The list has no data source, so it shows no rows."),
                fix: Engine.t("datalist.noBinder.fix", "Open the list's Source (Binder) and choose one, for example Form Data Binder.")});
        }
    });

    // 2 no columns (only once a binder is chosen: the columns come from it)
    Engine.register("datalist", "datalist.noColumns", function (data, o, add) {
        // a template list's columns are under column_* keys and are not "columns"; they count as columns here
        var columnKeys = templateKeys(data).filter(function (k) {
            return /^column_/.test(k);
        });
        if (binderClass(data) !== "" && items(data).filter(of("columns")).length === 0 && columnKeys.length === 0) {
            add({severity: "warning", elementId: "", path: [],
                message: Engine.t("datalist.noColumns", "The list has no columns, so its rows show nothing."),
                fix: Engine.t("datalist.noColumns.fix", "Drag at least one field from the palette into the list.")});
        }
    });

    // 3 two columns with the same id (error), or the same field shown twice (info)
    Engine.register("datalist", "datalist.duplicateColumnId", function (data, o, add) {
        var cols = items(data).filter(of("columns")), byId = {}, byName = {};
        cols.forEach(function (e) {
            if (e.id !== "") {
                byId[e.id] = (byId[e.id] || 0) + 1;
            }
            var name = e.node.className ? "" : str(e.node.name);
            if (name !== "") {
                (byName[name] = byName[name] || []).push(e);
            }
        });
        cols.forEach(function (e) {
            if (e.id !== "" && byId[e.id] > 1 && e.occurrence > 0) {
                add(mark(e, {severity: "error",
                    message: Engine.t("datalist.duplicateColumnId", "The column ID \"{0}\" is used by {1} columns; this is number {2}. Permissions, styling and selection apply to one of them only.",
                        [e.id, byId[e.id], e.occurrence + 1]),
                    fix: Engine.t("datalist.duplicateColumnId.fix", "Remove the copy, or drag the field in again so it gets its own ID.")}));
            }
        });
        Object.keys(byName).forEach(function (name) {
            byName[name].slice(1).forEach(function (e) {
                add(mark(e, {severity: "info",
                    message: Engine.t("datalist.duplicateColumnId.field", "The field \"{0}\" is shown in {1} columns.", [name, byName[name].length]),
                    fix: Engine.t("datalist.duplicateColumnId.field.fix", "Remove the extra column, unless the copies are meant to show the value in different formats.")}));
            });
        });
    });

    // 4 too many visible columns
    Engine.register("datalist", "datalist.tooManyColumns", function (data, o, add) {
        var visible = items(data).filter(of("columns")).filter(function (e) {
            return !isHidden(e.node);
        }).length;
        if (visible > o.maxVisibleColumns) {
            add({severity: "warning", elementId: "", path: [],
                message: Engine.t("datalist.tooManyColumns", "The list shows {0} columns; more than {1} are hard to read and slow to render, especially on mobile.",
                    [visible, o.maxVisibleColumns]),
                fix: Engine.t("datalist.tooManyColumns.fix", "Hide the columns that are not needed in the default view, or split the list into focused lists.")});
        }
    });

    // 5 a text filter that can only search "contains", which no ordinary index can serve. Form data binders only, as in
    // the App Review: a filter with no type set falls back to the text field filter at runtime.
    Engine.register("datalist", "datalist.textFilterLike", function (data, o, add) {
        if (FORM_ROW_BINDERS.indexOf(binderClass(data)) < 0) {
            return;
        }
        items(data).filter(of("filters")).forEach(function (e) {
            var type = obj(e.node.type), cls = simple(type.className);
            if (str(e.node.name) === "" || (cls !== "" && cls !== TEXT_FILTER)) {
                return;
            }
            if (str(obj(type.properties).filterSelection) === "") {
                add(mark(e, {severity: "info",
                    message: Engine.t("datalist.textFilterLike", "The filter \"{0}\" can only search \"contains\" (LIKE '%value%'), which scans the whole table. This matters once the table is large.",
                        [str(e.node.label) || str(e.node.name)]),
                    fix: Engine.t("datalist.textFilterLike.fix", "In the filter type, turn on a search option (String or Number) so users can choose \"starts with\" or an exact match.")}));
            }
        });
    });

    // 6 SELECT * and unbounded queries in a filter's JDBC options binder. The list's own JDBC binder is not checked:
    // the platform wraps its query for paging and counting, so the raw SQL would be misread.
    var ROW_BOUND = /\bLIMIT\b|\bROWNUM\b|\bFETCH\s+FIRST\b|\bTOP\s+\d+\b/i;
    var SELECT_FROM = /\bSELECT\b[\s\S]+?\bFROM\b/i;
    var SELECT_STAR = /\bSELECT\s*\*/i;
    var WHERE = /\bWHERE\b/i;
    var TAUTOLOGY = [/\b(\w+)\s*=\s*\1\b/i, /'([^']*)'\s*=\s*'\1'/, /"([^"]*)"\s*=\s*"\1"/, /\bWHERE\s+TRUE\b/i];

    function classifySql(sql) {
        var bounded = ROW_BOUND.test(sql) || (WHERE.test(sql) && !TAUTOLOGY.some(function (p) {
            return p.test(sql);
        }));
        return {selectStar: SELECT_STAR.test(sql), unbounded: SELECT_FROM.test(sql) && !bounded};
    }

    Engine.register("datalist", "datalist.unboundedSql", function (data, o, add) {
        items(data).filter(of("filters")).forEach(function (e) {
            var ob = obj(obj(obj(e.node.type).properties).optionsBinder);
            if (simple(ob.className).indexOf("Jdbc") !== 0) {
                return;
            }
            // blank SQL classifies as clean: nothing to report until a query is typed
            var p = obj(ob.properties), sql = str(p.sql) || str(p.query);
            var f = classifySql(sql), label = str(e.node.label) || str(e.node.name) || e.id;
            if (f.unbounded) {
                add(mark(e, {severity: "warning",
                    message: Engine.t("datalist.unboundedSql", "The filter \"{0}\" loads its options with a query that has no row limit, so every row becomes an option.", [label]),
                    fix: Engine.t("datalist.unboundedSql.fix", "Add a WHERE clause that bounds the result. Do not add a LIMIT: it silently drops valid choices. For a large set, use a text field filter instead.")}));
            }
            if (f.selectStar) {
                add(mark(e, {severity: "info",
                    message: Engine.t("datalist.unboundedSql.selectStar", "The filter \"{0}\" loads its options with SELECT *, which fetches every column.", [label]),
                    fix: Engine.t("datalist.unboundedSql.selectStar.fix", "Select only the value and label columns.")}));
            }
        });
    });

    // 7 a binder, action, formatter or filter that names a form or list that is not in the app
    Engine.register("datalist", "datalist.missingTarget", function (data, o, add, ctx) {
        var lookup = ctx && ctx.lookup;
        if (!lookup) {
            return;
        }
        var check = function (plugin, e, what) {
            plugin = obj(plugin);
            var p = obj(plugin.properties);
            (REFS[str(plugin.className)] || []).forEach(function (r) {
                var v = str(p[r[0]]), known = lookup[r[1]];
                // blank is "not configured yet", a hash variable is only known at runtime
                if (v === "" || HASH_VAR.test(v) || !known || typeof known !== "object" || (Object.prototype.hasOwnProperty.call(known, v) && known[v])) {
                    return;
                }
                var kind = kindWord(r[1]), issue = {severity: "error",
                    message: Engine.t("datalist.missingTarget", "{0} uses the {1} \"{2}\", which is not in this app. The list fails or shows nothing there.", [what, kind, v]),
                    fix: Engine.t("datalist.missingTarget.fix", "Choose an existing {0}, or create the {0} \"{1}\".", [kind, v])};
                if (e) {
                    add(mark(e, issue));
                } else {
                    issue.elementId = "";
                    issue.path = [];
                    add(issue);
                }
            });
        };
        check(data.binder, null, Engine.t("datalist.missingTarget.what.binder", "The list's data source"));
        items(data).forEach(function (e) {
            var n = e.node;
            if (e.array === "columns") {
                check(n.action, e, Engine.t("datalist.missingTarget.what.columnAction", "The column \"{0}\"'s action", [columnName(e)]));
                check(n.format, e, Engine.t("datalist.missingTarget.what.columnFormat", "The column \"{0}\"'s formatter", [columnName(e)]));
            } else if (e.array === "filters") {
                check(obj(obj(n.type).properties).optionsBinder, e,
                    Engine.t("datalist.missingTarget.what.filterBinder", "The filter \"{0}\"'s options binder", [str(n.label) || str(n.name) || e.id]));
            } else {
                var label = str(obj(n.properties).label) || e.id;
                check(n, e, e.array === "rowActions"
                    ? Engine.t("datalist.missingTarget.what.rowAction", "The row action \"{0}\"", [label])
                    : Engine.t("datalist.missingTarget.what.action", "The action \"{0}\"", [label]));
            }
        });
    });

    return Engine;
}));
