/*
 * App Guardrails: rules for the UI Builder (builder "userview"). They run on the UI definition (CustomBuilder.data),
 * checked against jw-community 8.2-SNAPSHOT (ubuilder.core.js initDefaultUserviewDataModel, addCategory,
 * updateElementId, getRuleObject; the menu property files in wflow-core properties/userview/*.json):
 *
 *   {
 *     className: "org.joget.apps.userview.model.Userview",
 *     properties: {id, name, description, welcomeMessage, logoutText, footerMessage},
 *     setting: {
 *       className: "org.joget.apps.userview.model.UserviewSetting",
 *       properties: {
 *         theme: {className, properties},
 *         permission: {className, properties},      the UI's permission; absent or className "" = none
 *         permission_rules: {...}                   optional extra rules, read by the permission tab
 *       }
 *     },
 *     categories: [{
 *       className: "org.joget.apps.userview.model.UserviewCategory",
 *       properties: {id: "category-<uuid>", label, permission, hide, permission_rules},
 *       menus: [{
 *         className: "org.joget.apps.userview.lib.FormMenu" (or another menu plugin),
 *         properties: {id: "<uuid>", customId, label, formId | datalistId | processDefId | processId, ...}
 *       }]
 *     }]
 *   }
 *
 * The canvas marks each menu with data-cbuilder-id = properties.id (the builder-assigned id, never customId), so an
 * issue's elementId is the menu's properties.id and occurrence counts menus with that same properties.id in document
 * order. Joget routes a menu on its customId when set, else on properties.id: that is the "effective id" below.
 * path is the key path into CustomBuilder.data: ["categories", c] or ["categories", c, "menus", m]; [] for the UI.
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./problems-engine.js"));
    } else {
        factory(root.BuilderProblems);
    }
}(typeof self !== "undefined" ? self : this, function (Engine) {
    "use strict";

    // no thresholds yet; kept so overrides for "userview" have a home
    Engine.defaults.userview = Engine.defaults.userview || {};

    // Built-in menu types that open another part of the app, and the property that names it. Keyed on the class,
    // never on the property name: formId means different things in different plugins, and a third-party menu is
    // missed rather than guessed at.
    var MENU_REFS = {
        "org.joget.apps.userview.lib.FormMenu": {property: "formId", kind: "forms", noun: "form"},
        "org.joget.apps.userview.lib.DataListMenu": {property: "datalistId", kind: "datalists", noun: "list"},
        "org.joget.apps.userview.lib.RunProcess": {property: "processDefId", kind: "processes", noun: "process"},
        "org.joget.apps.userview.lib.InboxMenu": {property: "processId", kind: "processes", noun: "process"}
    };

    /** The translated name of a kind of app part a menu can open. */
    function nounWord(noun) {
        return noun === "form" ? Engine.t("userview.missingTarget.noun.form", "form")
            : noun === "list" ? Engine.t("userview.missingTarget.noun.list", "list")
            : Engine.t("userview.missingTarget.noun.process", "process");
    }

    function str(v) {
        return v === undefined || v === null ? "" : String(v).trim();
    }

    function plain(label) {
        return str(label).replace(/<[^>]*>/g, "").trim();
    }

    /** Every menu in document order: {node, props, id, effectiveId, label, path, occurrence}. */
    function menus(data) {
        var out = [], seen = {};
        (Array.isArray(data.categories) ? data.categories : []).forEach(function (cat, c) {
            if (!cat || typeof cat !== "object" || !Array.isArray(cat.menus)) {
                return;
            }
            cat.menus.forEach(function (menu, m) {
                if (!menu || typeof menu !== "object") {
                    return;
                }
                var props = menu.properties && typeof menu.properties === "object" ? menu.properties : {};
                var id = str(props.id), custom = str(props.customId);
                var entry = {node: menu, props: props, id: id, customId: custom, effectiveId: custom || id,
                    label: plain(props.label) || Engine.t("userview.menu.unlabelled", "(unlabelled menu)"), path: ["categories", c, "menus", m], occurrence: 0};
                if (id !== "") {
                    entry.occurrence = seen[id] || 0;
                    seen[id] = entry.occurrence + 1;
                }
                out.push(entry);
            });
        });
        return out;
    }

    function categories(data) {
        var out = [], seen = {};
        (Array.isArray(data.categories) ? data.categories : []).forEach(function (cat, c) {
            if (!cat || typeof cat !== "object") {
                return;
            }
            var props = cat.properties && typeof cat.properties === "object" ? cat.properties : {};
            var id = str(props.id), occ = 0;
            if (id !== "") {
                occ = seen[id] || 0;
                seen[id] = occ + 1;
            }
            out.push({node: cat, id: id, label: plain(props.label) || Engine.t("userview.category.unlabelled", "(unlabelled category)"), path: ["categories", c],
                occurrence: occ, menuCount: Array.isArray(cat.menus) ? cat.menus.filter(function (m) {
                    return m && typeof m === "object";
                }).length : 0});
        });
        return out;
    }

    function mark(entry, extra) {
        var issue = {elementId: entry.id, path: entry.path, occurrence: entry.occurrence};
        Object.keys(extra).forEach(function (k) {
            issue[k] = extra[k];
        });
        return issue;
    }

    // 1 the UI has no permission: anyone can open it without logging in. A chosen permission plugin, Anonymous
    // included, is a recorded decision and is not flagged; menu permissions cannot widen the UI's, so they are not read.
    Engine.register("userview", "userview.noPermission", function (data, o, add) {
        var setting = data.setting && typeof data.setting === "object" ? data.setting : null;
        var props = setting && setting.properties && typeof setting.properties === "object" ? setting.properties : {};
        var perm = props.permission;
        if (perm && typeof perm === "object" && str(perm.className) !== "") {
            return;
        }
        add({severity: "warning", elementId: "", path: ["setting", "properties", "permission"],
            message: Engine.t("userview.noPermission", "The UI has no permission set, so anyone can open it without logging in, with every menu, list and form in it."),
            fix: Engine.t("userview.noPermission.fix", "Set a permission in the UI's Permission settings. If the UI is meant to be public, choose the Anonymous permission so the choice is recorded.")});
    });

    // 2 two menus with the same effective id: Joget opens the first match, so the others cannot be reached
    Engine.register("userview", "userview.duplicateMenuId", function (data, o, add) {
        var all = menus(data).filter(function (e) {
            return e.effectiveId !== "";
        });
        var groups = {};
        all.forEach(function (e) {
            (groups[e.effectiveId] = groups[e.effectiveId] || []).push(e);
        });
        all.forEach(function (e) {
            var group = groups[e.effectiveId];
            if (group.length < 2) {
                return;
            }
            var others = group.filter(function (x) {
                return x !== e;
            }).map(function (x) {
                return "\"" + x.label + "\"";
            });
            add(mark(e, {severity: "error",
                message: Engine.t("userview.duplicateMenuId", "The menu \"{0}\" has the ID \"{1}\", like {2}. " +
                        "Joget opens the first match, so the others cannot be reached; this can stay hidden while permissions show only one of them.",
                        [e.label, e.effectiveId, others.join(", ")]),
                fix: Engine.t("userview.duplicateMenuId.fix", "Give each menu its own Custom ID, then update any links or permission rules that used the shared ID.")}));
        });
    });

    // 3 a menu with no custom id: its address is the builder's generated id, which changes when the menu is copied
    Engine.register("userview", "userview.autogeneratedMenuId", function (data, o, add) {
        menus(data).forEach(function (e) {
            if (e.customId === "") {
                add(mark(e, {severity: "info",
                    message: Engine.t("userview.autogeneratedMenuId", "The menu \"{0}\" has no Custom ID, so its link uses the generated ID \"{1}\", which changes when the menu is copied or recreated.",
                        [e.label, e.id]),
                    fix: Engine.t("userview.autogeneratedMenuId.fix", "Set a short Custom ID, such as \"leave_list\", before sharing links to the menu.")}));
            }
        });
    });

    // 4 a built-in menu that opens a form, list or process the app does not have
    Engine.register("userview", "userview.missingTarget", function (data, o, add, ctx) {
        var lookup = ctx && ctx.lookup;
        if (!lookup) {
            return;
        }
        menus(data).forEach(function (e) {
            var ref = MENU_REFS[str(e.node.className)];
            if (!ref) {
                return;
            }
            var known = lookup[ref.kind];
            // blank is not configured (a different problem); a "#" is a hash variable or a qualified
            // app#version#process id, resolved at runtime rather than against this app's ids
            var target = str(e.props[ref.property]);
            if (!known || typeof known !== "object" || target === "" || target.indexOf("#") >= 0) {
                return;
            }
            if (Object.prototype.hasOwnProperty.call(known, target) && known[target]) {
                return;
            }
            add(mark(e, {severity: "error",
                message: Engine.t("userview.missingTarget", "The menu \"{0}\" opens the {1} \"{2}\", which is not in this app. The page fails when the menu is opened.",
                    [e.label, nounWord(ref.noun), target]),
                fix: Engine.t("userview.missingTarget.fix", "Point the menu at an existing {0}, or delete the menu.", [nounWord(ref.noun)])}));
        });
    });

    // 5 a category with no menus, in a UI that has menus elsewhere (a UI with none at all is rule 6)
    Engine.register("userview", "userview.emptyCategory", function (data, o, add) {
        var cats = categories(data);
        var total = cats.reduce(function (n, c) {
            return n + c.menuCount;
        }, 0);
        if (total === 0) {
            return;
        }
        cats.forEach(function (c) {
            if (c.menuCount === 0) {
                add(mark(c, {severity: "info",
                    message: Engine.t("userview.emptyCategory", "The category \"{0}\" has no menus.", [c.label]),
                    fix: Engine.t("userview.emptyCategory.fix", "Add menus to it, or delete it.")}));
            }
        });
    });

    // 6 the UI has no menus at all
    Engine.register("userview", "userview.noMenus", function (data, o, add) {
        if (menus(data).length === 0) {
            add({severity: "info", elementId: "", path: ["categories"],
                message: Engine.t("userview.noMenus", "The UI has no menus, so users see an empty page."),
                fix: Engine.t("userview.noMenus.fix", "Add a category and a menu, such as a Form or List menu.")});
        }
    });

    return Engine;
}));
