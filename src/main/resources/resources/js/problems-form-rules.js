/*
 * App Guardrails: rules for the Form Builder. They run on the form definition (CustomBuilder.data): the form's
 * properties and its tree of elements. A field with the id "abc" is stored in the column c_abc of the table
 * app_fd_<tableName>, which is where the naming limits come from.
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./problems-engine.js"));
    } else {
        factory(root.BuilderProblems);
    }
}(typeof self !== "undefined" ? self : this, function (Engine) {
    "use strict";

    var TABLE_PREFIX = "app_fd_", COLUMN_PREFIX = "c_";
    // columns every table has already
    var BUILT_IN = ["id", "datecreated", "datemodified", "createdby", "createdbyname", "modifiedby", "modifiedbyname"];
    // elements that hold other elements, act on the form, or (a subform, a grid) store into their own table
    var NOT_STORED = ["Section", "Column", "SubForm", "Grid", "CustomHTML", "LinkButton", "SubmitButton", "SaveAsDraftButton"];

    function stores(entry) {
        return entry.id !== "" && NOT_STORED.indexOf(entry.simpleName) < 0 && !/Button$/.test(entry.simpleName);
    }

    function formProps(data) {
        return data.properties || {};
    }

    function mark(entry, extra) {
        var issue = {elementId: entry.id, path: entry.path, occurrence: entry.occurrence};
        Object.keys(extra).forEach(function (k) {
            issue[k] = extra[k];
        });
        return issue;
    }

    // 1 column name too long: c_ + the field id
    Engine.register("form", "form.columnNameTooLong", function (data, o, add) {
        Engine.walk(data).forEach(function (e) {
            if (!stores(e)) {
                return;
            }
            var len = COLUMN_PREFIX.length + e.id.length;
            if (len > o.maxIdentifierLength) {
                add(mark(e, {severity: "error",
                    message: Engine.t("form.columnNameTooLong.error", "The column name c_{0} is {1} characters; databases allow {2}.", [e.id, len, o.maxIdentifierLength]),
                    fix: Engine.t("form.columnNameTooLong.error.fix", "Shorten the field ID to {0} characters or fewer.", [o.maxIdentifierLength - COLUMN_PREFIX.length])}));
            } else if (len > o.warnIdentifierLength) {
                add(mark(e, {severity: "warning",
                    message: Engine.t("form.columnNameTooLong.warning", "The column name c_{0} is {1} characters, close to the database limit of {2}.", [e.id, len, o.maxIdentifierLength]),
                    fix: Engine.t("form.columnNameTooLong.warning.fix", "Use a shorter field ID.")}));
            }
        });
    });

    // 2 table name too long: app_fd_ + the table name
    Engine.register("form", "form.tableNameTooLong", function (data, o, add) {
        var table = String(formProps(data).tableName || "");
        if (table === "") {
            return;
        }
        var len = TABLE_PREFIX.length + table.length, limit = o.maxIdentifierLength - TABLE_PREFIX.length;
        if (len > o.maxIdentifierLength) {
            add({severity: "error", elementId: "", path: [],
                message: Engine.t("form.tableNameTooLong.error", "The table name {0} is {1} characters; databases allow {2}.", [TABLE_PREFIX + table, len, o.maxIdentifierLength]),
                fix: Engine.t("form.tableNameTooLong.error.fix", "Shorten the form's Table Name to {0} characters or fewer.", [limit])});
        } else if (len > o.warnIdentifierLength) {
            add({severity: "warning", elementId: "", path: [],
                message: Engine.t("form.tableNameTooLong.warning", "The table name {0} is {1} characters, close to the database limit of {2}.", [TABLE_PREFIX + table, len, o.maxIdentifierLength]),
                fix: Engine.t("form.tableNameTooLong.warning.fix", "Use a shorter Table Name.")});
        }
    });

    // 3 characters the column cannot hold
    Engine.register("form", "form.badIdCharacters", function (data, o, add) {
        Engine.walk(data).forEach(function (e) {
            if (e.id === "" || /^[0-9a-zA-Z_]+$/.test(e.id)) {
                return;
            }
            if (/^[0-9a-zA-Z_-]+$/.test(e.id)) {
                add(mark(e, {severity: "warning",
                    message: Engine.t("form.badIdCharacters.hyphen", "The ID \"{0}\" has a hyphen. It is accepted, but needs quoting in SQL and breaks hash variables.", [e.id]),
                    fix: Engine.t("form.badIdCharacters.hyphen.fix", "Use letters, digits and underscores only.")}));
            } else {
                add(mark(e, {severity: "error",
                    message: Engine.t("form.badIdCharacters.other", "The ID \"{0}\" has characters a column name cannot hold.", [e.id]),
                    fix: Engine.t("form.badIdCharacters.other.fix", "Use letters, digits and underscores only, with no spaces, dots or accents.")}));
            }
        });
    });

    // 4 an id the platform stores under another name: one that starts with a digit (all lines), or class, true, false
    // and null (DX 9 and later). The column is still c_<id>
    var RESERVED = ["class", "true", "false", "null"];
    Engine.register("form", "form.rewrittenId", function (data, o, add) {
        Engine.walk(data).forEach(function (e) {
            if (!stores(e)) {
                return;
            }
            if (/^[0-9]/.test(e.id)) {
                add(mark(e, {severity: "warning",
                    message: Engine.t("form.rewrittenId.digit", "The ID \"{0}\" starts with a digit, so the platform reads and writes its value under the property name t__{0} (the column is still c_{0}). It works, but custom queries and scripts can trip on it.", [e.id]),
                    fix: Engine.t("form.rewrittenId.digit.fix", "Start the ID with a letter.")}));
            } else if (RESERVED.indexOf(e.id.toLowerCase()) >= 0) {
                add(mark(e, {severity: "info",
                    message: Engine.t("form.rewrittenId.reserved", "The ID \"{0}\" is a reserved word. On DX 9 and later its value is read and written under the property name t__{0} (the column is still c_{0}).", [e.id]),
                    fix: Engine.t("form.rewrittenId.reserved.fix", "Use another ID, such as {0}_value.", [e.id])}));
            }
        });
    });

    // 5 an id the table already has a column for (a field called id is the documented way to show the record id)
    Engine.register("form", "form.builtInColumn", function (data, o, add) {
        Engine.walk(data).forEach(function (e) {
            if (stores(e) && e.id.toLowerCase() !== "id" && BUILT_IN.indexOf(e.id.toLowerCase()) >= 0) {
                add(mark(e, {severity: "info",
                    message: Engine.t("form.builtInColumn", "The ID \"{0}\" is the name of a column every table already has (dateCreated, dateModified, createdBy, createdByName, modifiedBy, modifiedByName).", [e.id]),
                    fix: Engine.t("form.builtInColumn.fix", "Fine to show or set that value; rename the field if you meant a separate one.")}));
            }
        });
    });

    // 6 ids that differ only by case are one column on a case-insensitive database
    Engine.register("form", "form.caseOnlyDuplicate", function (data, o, add) {
        var byLower = {};
        var all = Engine.walk(data).filter(stores);
        all.forEach(function (e) {
            var k = e.id.toLowerCase();
            (byLower[k] = byLower[k] || {}).__ids = byLower[k].__ids || {};
            byLower[k].__ids[e.id] = true;
        });
        all.forEach(function (e) {
            var names = Object.keys(byLower[e.id.toLowerCase()].__ids);
            if (names.length > 1) {
                add(mark(e, {severity: "error",
                    message: Engine.t("form.caseOnlyDuplicate", "The ID \"{0}\" differs only by case from {1}. On MySQL and MariaDB these are one column.", [e.id, names.filter(function (n) {
                        return n !== e.id;
                    }).map(function (n) {
                        return "\"" + n + "\"";
                    }).join(", ")]),
                    fix: Engine.t("form.caseOnlyDuplicate.fix", "Give each field an ID that differs by more than case.")}));
            }
        });
    });

    // the nearest section above an element that is shown only for some values, from the path (indexes through the
    // elements arrays); null when there is none
    function conditional(data, path) {
        var list = data.elements, found = null;
        for (var i = 0; i < path.length - 1 && Array.isArray(list); i++) {
            var node = list[path[i]];
            if (node && node.properties && String(node.properties.visibilityControl || "") !== "") {
                found = node;
            }
            list = node && node.elements;
        }
        return found;
    }

    // 7 the same id on two stored fields (a section, custom HTML or a button sharing an id does not write a column)
    Engine.register("form", "form.duplicateId", function (data, o, add) {
        var groups = {};
        Engine.walk(data).filter(stores).forEach(function (e) {
            (groups[e.id] = groups[e.id] || []).push(e);
        });
        Object.keys(groups).forEach(function (id) {
            var g = groups[id];
            if (g.length < 2) {
                return;
            }
            // two sections shown for different values of one control are a common pattern: one value is stored
            var sections = g.map(function (e) {
                return conditional(data, e.path);
            });
            var shown = sections.every(function (sec, i) {
                return sec !== null && sections.indexOf(sec) === i; // each copy in its own conditional section
            });
            g.slice(1).forEach(function (e, i) {
                add(mark(e, {severity: shown ? "warning" : "error",
                    message: shown
                        ? Engine.t("form.duplicateId.shown", "The ID \"{0}\" is used by {1} fields; this is number {2}. They write the same column, which is fine only because each sits in a section shown for a different value.", [id, g.length, i + 2])
                        : Engine.t("form.duplicateId", "The ID \"{0}\" is used by {1} fields; this is number {2}. They write the same column.", [id, g.length, i + 2]),
                    fix: shown ? Engine.t("form.duplicateId.shown.fix", "Check that only one of the sections is ever shown at a time.") : Engine.t("form.duplicateId.fix", "Give every field its own ID.")}));
            });
        });
    });

    // 8 an element with the same id as the form
    Engine.register("form", "form.idSameAsForm", function (data, o, add) {
        var formId = String(formProps(data).id || "");
        if (formId === "") {
            return;
        }
        Engine.walk(data).forEach(function (e) {
            if (e.id === formId) {
                add(mark(e, {severity: "warning",
                    message: Engine.t("form.idSameAsForm", "This element has the same ID as the form (\"{0}\"), which makes the page's HTML ids and hash variables ambiguous.", [formId]),
                    fix: Engine.t("form.idSameAsForm.fix", "Rename the element or the form.")}));
            }
        });
    });

    // 9 too many columns in one table (this form only; forms sharing the table are checked in a later batch)
    Engine.register("form", "form.tooManyColumns", function (data, o, add) {
        var seen = {}, n = 0;
        Engine.walk(data).filter(stores).forEach(function (e) {
            var k = e.id.toLowerCase();
            if (!seen[k]) {
                seen[k] = true;
                n++;
            }
        });
        if (n > o.columnCountError) {
            add({severity: "error", elementId: "", path: [],
                message: Engine.t("form.tooManyColumns.error", "The form has {0} fields, so its table has about {0} columns. More than {1} slows loading and saving and nears the database limits.", [n, o.columnCountError]),
                fix: Engine.t("form.tooManyColumns.error.fix", "Split the form into several forms, or move repeating groups into a grid or subform.")});
        } else if (n > o.columnCountWarn) {
            add({severity: "warning", elementId: "", path: [],
                message: Engine.t("form.tooManyColumns.warning", "The form has {0} fields, so its table has about {0} columns; the warning starts at {1}.", [n, o.columnCountWarn]),
                fix: Engine.t("form.tooManyColumns.warning.fix", "Consider splitting the form, or moving repeating groups into a grid or subform.")});
        }
    });

    return Engine;
}));
