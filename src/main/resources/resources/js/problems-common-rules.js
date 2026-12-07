/*
 * App Guardrails: rules for every builder. They run on the definition being edited (CustomBuilder.data) and on the
 * palette (ctx.palette = CustomBuilder.paletteElements). Both do nothing while ctx.palette is null or empty.
 *
 * Which nodes are checked
 *   A node is any object {className: "<string>", properties: {...}}, found by a walk of every nested object and array.
 *   Only class names with a dot are checked, as core does (AppUtil.findCustomPlugins, p.contains(".")): process builder
 *   nodes ("activity", "transition"), API Connector ids and builder pseudo-elements ("permission-rule",
 *   "userview-header") are never plugin classes.
 *   A node is "top-level" when no "properties" key lies between it and the root (form elements, list actions, userview
 *   menus, report elements), and "nested" when it is a plugin chosen inside another node's settings (a binder, a theme,
 *   a validator).
 *
 * Where an issue points
 *   path        the indexes through "elements" arrays from the root, the Form Builder convention (Engine.walk), when the
 *               element is in an elements tree; otherwise [] (list actions, userview menus, report parts).
 *   elementId   node.properties.id when present; for a nested plugin without an id, the id of the element it is set in.
 *   occurrence  as Engine.walk counts it, for elements in the elements tree; otherwise 0.
 *   location    extra field: the full key path from the root to the node, e.g. ["categories", 0, "menus", 2] or
 *               [... "properties", "loadBinder"]. Always present.
 *
 * common.missingPlugin (error)
 *   A top-level node whose class is not in the palette, or whose palette entry has isMissing. Mirrors
 *   AppUtil.findCustomPlugins (8.2 lines 2141-2162, 9.1 lines 1942-1968):
 *   - only class names with a dot;
 *   - never the Userview model classes (Userview, UserviewCategory, UserviewSetting, UserviewPage, UserviewLayout,
 *     UserviewPermission), nor the Theme Builder classes (prefix org.joget.plugin.enterprise.BuilderTheme). The
 *     Userview ones are covered by the core model package prefix below.
 *   Narrower than core, to stay free of false alarms:
 *   - nested plugins are not checked: the palette lists only what the builder's palette offers, so a binder, theme or
 *     validator is never in it even when installed;
 *   - the root node and the core model packages (org.joget.apps.form.model., .userview.model., .datalist.model.) are
 *     not checked: they ship with the platform.
 *
 * common.requiredEmpty (warning)
 *   A required setting left empty, as the property editor (wflow-consoleweb js/jquery/jquery.propertyeditor.js, the
 *   same on 8.2-SNAPSHOT and 9.1-SNAPSHOT for everything below; line numbers are 8.2) would report it on save. It runs
 *   on every node whose palette entry has propertyOptions (an array of pages). Mirrored behaviours:
 *   - required: the setting's required is the string "true", any case (Type.validate, 2816). A non-string required
 *     makes the editor throw, so it is skipped.
 *   - conditional required: required_validation_control_field / _value, with ";"-separated parallel lists that must
 *     all match, and required_validation_control_use_regex (2808-2815, internalDynamicOptionsCheckValue 1272-1328).
 *     The values compared are the ones the editor saves: shown settings only, no defaults (Editor.getData 1609,
 *     Page.getData 2034). If use_regex is missing the editor throws (2812), so the setting is skipped.
 *   - empty: undefined, null, "", "%%%%%%%%" or an empty array (2802-2805). "%%%%%%%%" is an empty password: the
 *     password type saves its value wrapped as "%%%%" + value + "%%%%" (6589-6603), so an empty one is eight percent
 *     signs. Types read through the base getData trim the value first (2895), so spaces only count as empty for them.
 *   - a default value: a required setting with a default is not an error (2797-2799, 2821). The builder opens a top-level
 *     element without defaultPropertyValues (builder/builder.js editProperties), so this applies only to nested
 *     plugins, whose sub-editor loads the plugin's defaults (elementselect 9599-9617); the palette entry's properties
 *     are used. A default of "" does not count (2215-2218).
 *   - elementselect: only required counts, not the conditional form; empty when className is "" or missing; a
 *     default counts only when its className is not "" (9197-9220).
 *   - hidden settings are not validated (Page.validate 2104, Type.isHidden 3078): a setting whose control_field /
 *     control_value (both present, 2904-2913) does not match, or a page whose own control_field does not match
 *     (Page.render 2150-2159, Page.validate 2080).
 *   - control_field / control_value matching (bindDynamicOptionsEvent 581-673, dynamicOptionsCheckValue 1230-1237):
 *     with one control field only the first ";" part of control_value is used (584, 589); with several fields
 *     (";"-separated) each is paired by position with a value and all must match (1238-1271). A control field that is
 *     itself hidden never matches (1231) and is left out of a several-field match (1265). Its value is read with its
 *     default (getData(true)). A value with ";" (checkboxes) matches when any part matches; an elementselect value
 *     matches on its className (1285-1293). With control_use_regex "true" a value matches when new RegExp(v).exec(value)
 *     returns an array holding the whole value (1300-1313).
 *   - a control field living on the parent editor: for a nested plugin, a one-field control is looked up in the
 *     plugin's own settings first, then in the settings of the element the editor was opened for (596-602). A
 *     several-field control looks only at the plugin's own settings (1248-1255).
 *   - a nested plugin is validated only while the setting that holds it is shown (Page.validate 2104 calls
 *     elementselect.validate, which validates the sub-pages, 9222-9230).
 *   - a selectbox with no matching option shows, and saves, its first option (SelectBox.renderField 6933-6952 with the
 *     base getData 2886), so an empty selectbox whose fixed options have no "" choice is not an error.
 *   - skipped types: header and hidden (their validate does nothing, 3093, 3109); gridcombine (own validate on other
 *     keys, 8214), cssstyle and colorscheme (data built from several keys or the page, 10773, 10994), gridfixedrow,
 *     imageradio and iconbuttons (the base getData does not read their value), custom and any type a plugin adds.
 *     readonly and label use the base validate, so they are checked like a text field.
 *   Whenever the outcome cannot be known (a control field not declared in the options, an invalid regex, a value that
 *   depends on options loaded by ajax, a control field on a hidden page, a loop of control fields), the setting is
 *   skipped.
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory(require("./problems-engine.js"));
    } else {
        factory(root.BuilderProblems);
    }
}(typeof self !== "undefined" ? self : this, function (Engine) {
    "use strict";

    var UNKNOWN = {};
    var EMPTY_PASSWORD = "%%%%%%%%";
    var MAX_DEPTH = 100;

    // AppUtil.findCustomPlugins skips the Theme Builder classes, and the six Userview model classes, which the
    // org.joget.apps.userview.model. prefix below covers along with the platform's other model classes
    var NOT_PLUGIN_PREFIXES = ["org.joget.plugin.enterprise.BuilderTheme", "org.joget.apps.form.model.",
        "org.joget.apps.userview.model.", "org.joget.apps.datalist.model."];

    // types validated by the base Type.validate on the value saved under the setting's name
    var CHECKED_TYPES = ["textfield", "icon-textfield", "password", "textarea", "number", "color", "checkbox", "radio",
        "selectbox", "multiselect", "sortableselect", "grid", "repeater", "htmleditor", "codeeditor", "elementselect",
        "elementmultiselect", "autocomplete", "file", "image", "label", "readonly"];
    // types read by the base getData, which trims
    var TRIMMED_TYPES = ["textfield", "textarea", "color", "selectbox", "autocomplete", "file", "image", "label", "readonly",
        "hidden"];
    // types whose saved value a control field can be compared with
    var CONTROL_TYPES = ["textfield", "icon-textfield", "textarea", "number", "color", "checkbox", "radio", "selectbox",
        "multiselect", "sortableselect", "elementselect", "autocomplete", "file", "image", "label", "readonly", "hidden",
        "htmleditor", "codeeditor"];

    function has(list, v) {
        return list.indexOf(v) >= 0;
    }

    function startsWithAny(s, prefixes) {
        for (var i = 0; i < prefixes.length; i++) {
            if (s.indexOf(prefixes[i]) === 0) {
                return true;
            }
        }
        return false;
    }

    function isObject(v) {
        return v !== null && typeof v === "object" && !Array.isArray(v);
    }

    function isNode(v) {
        return isObject(v) && typeof v.className === "string" && isObject(v.properties);
    }

    function hasPalette(ctx) {
        return !!(ctx && isObject(ctx.palette) && Object.keys(ctx.palette).length > 0);
    }

    function simpleName(cls) {
        return cls.substring(cls.lastIndexOf(".") + 1);
    }

    function plainText(html) {
        return String(html).replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
            .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s*\*\s*$/, "").trim();
    }

    function idOf(node) {
        var id = node && node.properties ? node.properties.id : undefined;
        return id === undefined || id === null ? "" : String(id);
    }

    /*
     * Every node in the definition, in document order: {node, location, topLevel, parent, holderKey, editorRoot,
     * target}. parent is the nearest enclosing node entry, holderKey the setting of the parent that holds a nested node,
     * editorRoot the top-level entry whose editor a nested node is edited in, target the entry the builder can select.
     */
    function collect(data) {
        var entries = [], walked = Engine.walk(data);
        var place = function (node) {
            for (var i = 0; i < walked.length; i++) {
                if (walked[i].node === node) {
                    return walked[i];
                }
            }
            return null;
        };
        var visit = function (v, location, parent, underProps, holderKey, depth) {
            if (depth > MAX_DEPTH || v === null || typeof v !== "object") {
                return;
            }
            if (Array.isArray(v)) {
                v.forEach(function (x, i) {
                    visit(x, location.concat(i), parent, underProps, holderKey, depth + 1);
                });
                return;
            }
            var entry = parent;
            if (isNode(v)) {
                entry = {node: v, location: location, topLevel: !underProps, parent: parent,
                    holderKey: underProps ? holderKey : null, isRoot: location.length === 0};
                entry.editorRoot = entry.topLevel ? entry : parent.editorRoot;
                var w = place(v);
                entry.walked = w;
                entry.target = entry.topLevel || !parent ? entry : parent.target;
                entries.push(entry);
            }
            Object.keys(v).forEach(function (k) {
                if (entry && v === entry.node && k === "properties") {
                    Object.keys(v.properties).forEach(function (pk) {
                        visit(v.properties[pk], location.concat("properties", pk), entry, true, pk, depth + 1);
                    });
                } else {
                    visit(v[k], location.concat(k), entry, underProps, holderKey, depth + 1);
                }
            });
        };
        visit(data, [], null, false, null, 0);
        return entries;
    }

    function issueFor(entry, extra) {
        var t = entry.target, id = idOf(entry.node);
        var issue = {
            elementId: id !== "" ? id : idOf(t.node),
            path: t.walked ? t.walked.path : [],
            occurrence: t.walked ? t.walked.occurrence : 0,
            location: entry.location
        };
        Object.keys(extra).forEach(function (k) {
            issue[k] = extra[k];
        });
        return issue;
    }

    function paletteLabel(ctx, cls) {
        var p = ctx.palette[cls];
        var label = p && p.label ? plainText(p.label) : "";
        return label !== "" ? label : simpleName(cls);
    }

    function describe(ctx, entry) {
        var label = paletteLabel(ctx, entry.node.className), id = Engine.displayName(entry.node);
        return id !== "" ? Engine.t("common.describe", "{0} \"{1}\"", [label, id]) : label;
    }

    /*
     * The palette lists only some of a builder's plugins: the elements a developer drags onto the canvas. The plugins
     * chosen in a setting (a list's binder, formatters and filter types, a UI's theme and permission, a process
     * activity's tool) are not in it, so a class missing from the palette says nothing about those. This says, per
     * builder, which places in the definition the palette is the authority for.
     */
    function paletteOwns(builder, loc) {
        if (builder === "form") {
            return true;
        }
        if (builder === "datalist") {
            // display columns and actions (a template list keeps them under column_*, action_* and rowAction_* keys)
            return loc.length === 2 && typeof loc[1] === "number" && (loc[0] === "rowActions" || loc[0] === "actions" || loc[0] === "columns") ||
                    /^(rowAction|action|column)_/.test(String(loc[0])) && (loc.length === 1 || loc.length === 2 && typeof loc[1] === "number");
        }
        if (builder === "userview") {
            return loc.length === 4 && loc[0] === "categories" && loc[2] === "menus";
        }
        if (builder === "api") {
            // the API Builder's palette lists every API plugin that is installed, and the definition keeps them in elements
            return loc.length === 2 && loc[0] === "elements" && typeof loc[1] === "number";
        }
        return false;
    }

    // 1 a plugin that is not installed
    Engine.registerCommon("common.missingPlugin", function (data, o, add, ctx) {
        if (!hasPalette(ctx)) {
            return;
        }
        collect(data).forEach(function (e) {
            var cls = e.node.className;
            if (!e.topLevel || e.isRoot || cls.indexOf(".") < 0 || startsWithAny(cls, NOT_PLUGIN_PREFIXES) || !paletteOwns(ctx.builder, e.location)) {
                return;
            }
            var p = ctx.palette[cls];
            if (p && !p.isMissing) {
                return;
            }
            var id = idOf(e.node);
            add(issueFor(e, {severity: "error",
                message: id !== "" ?
                        Engine.t("common.missingPlugin", "The plugin {0} (used by \"{1}\") is not installed, so this element cannot load or run.", [cls, id]) :
                        Engine.t("common.missingPlugin.noId", "The plugin {0} is not installed, so this element cannot load or run.", [cls]),
                fix: Engine.t("common.missingPlugin.fix", "Install the plugin from the Marketplace or the plugin manager, or remove the element.")}));
        });
    });

    /* ------------------------------------------------------------------ required settings */

    // the settings of one node, as the editor sees them: {entry, pages, byName: {name: {prop, page}}, defaults}
    function scopeOf(ctx, entry) {
        if (!entry || entry.scope !== undefined) {
            return entry ? entry.scope : null;
        }
        entry.scope = null;
        var p = ctx.palette[entry.node.className];
        if (!p || p.isMissing || !Array.isArray(p.propertyOptions) || entry.node.className.indexOf(".") < 0) {
            return null;
        }
        var byName = {};
        p.propertyOptions.forEach(function (page) {
            if (!isObject(page) || !Array.isArray(page.properties)) {
                return;
            }
            page.properties.forEach(function (prop) {
                if (isObject(prop) && typeof prop.name === "string" && prop.name !== "" && byName[prop.name] === undefined) {
                    byName[prop.name] = {prop: prop, page: page};
                }
            });
        });
        // only a nested plugin's sub-editor has defaults (see the header)
        var defaults = !entry.topLevel && isObject(p.properties) ? p.properties : null;
        entry.scope = {entry: entry, pages: p.propertyOptions, byName: byName, defaults: defaults, busy: {}};
        return entry.scope;
    }

    function defaultOf(scope, name) {
        if (!scope.defaults) {
            return null;
        }
        var d = scope.defaults[name];
        return d === undefined || d === "" ? null : d;
    }

    function hasControl(def, prefix) {
        var f = def[prefix + "control_field"], v = def[prefix + "control_value"];
        return f !== undefined && f !== null && v !== undefined && v !== null;
    }

    function staticOptions(prop) {
        if (prop.options_ajax || prop.options_callback || !Array.isArray(prop.options)) {
            return null;
        }
        return prop.options.filter(isObject).map(function (op) {
            return op.value === undefined || op.value === null ? "" : String(op.value);
        });
    }

    /*
     * The value the editor's getData returns for a setting: raw (useDefault false, what is saved and validated) or with
     * the default (useDefault true, what a control field is compared with). Returns UNKNOWN when it cannot be known.
     */
    function valueOf(scope, prop, useDefault) {
        var type = String(prop.type).toLowerCase();
        var v = scope.entry.node.properties[prop.name];
        if (type === "elementselect") {
            if (isObject(v)) {
                v = v.className === undefined || v.className === null ? "" : String(v.className);
            } else if (v === undefined || v === null) {
                v = "";
            } else if (typeof v !== "string") {
                return UNKNOWN;
            }
            if (v === "" && useDefault) {
                var dObj = defaultOf(scope, prop.name);
                if (dObj !== null) {
                    return isObject(dObj) ? String(dObj.className || "") : String(dObj);
                }
            }
            return v;
        }
        if (!has(CONTROL_TYPES, type) || isObject(v) || Array.isArray(v)) {
            return UNKNOWN;
        }
        var s = v === undefined || v === null ? "" : String(v);
        var opts = staticOptions(prop);
        if (type === "selectbox") {
            if (opts === null) {
                if (s === "") {
                    return UNKNOWN;
                }
            } else if (opts.indexOf(s) < 0) {
                if (opts.length === 0) {
                    return UNKNOWN;
                }
                s = opts[0];
            }
        } else if ((type === "radio" || type === "checkbox") && opts !== null) {
            s = s.split(";").filter(function (x) {
                return opts.indexOf(x) >= 0;
            }).join(";");
        }
        if (s === "" && useDefault) {
            var d = defaultOf(scope, prop.name);
            if (d !== null) {
                s = String(d);
            }
        }
        return has(TRIMMED_TYPES, type) ? s.trim() : s;
    }

    // internalDynamicOptionsCheckValue: every name must match its value; returns true, false or UNKNOWN
    function matches(data, names, wanted, isRegex) {
        var nameList = String(names).split(";"), wantList = String(wanted).split(";");
        for (var j = 0; j < nameList.length; j++) {
            var value = data[nameList[j]], want = wantList[j], values;
            if (value === undefined || value === null) {
                values = [""];
            } else if (value.indexOf(";") !== -1 && !/<[a-zA-Z!\/]/.test(value)) {
                values = value.split(";");
            } else {
                values = [value];
            }
            var r = false;
            for (var i = 0; i < values.length && !r; i++) {
                if (isRegex) {
                    var result;
                    try {
                        result = new RegExp(want).exec(values[i]);
                    } catch (e) {
                        return UNKNOWN;
                    }
                    r = Array.isArray(result) ? result.indexOf(values[i]) !== -1 : result === values[i];
                } else {
                    r = values[i] === want;
                }
            }
            if (!r) {
                return false;
            }
        }
        return true;
    }

    // where a control field is looked up: own settings, then (one field only) the element the editor was opened for
    function findControl(scope, name, ownOnly, ctx) {
        if (scope.byName[name]) {
            return {scope: scope, def: scope.byName[name]};
        }
        if (!ownOnly && !scope.entry.topLevel) {
            var top = scopeOf(ctx, scope.entry.editorRoot);
            if (top && top.byName[name]) {
                return {scope: top, def: top.byName[name]};
            }
        }
        return null;
    }

    // a setting's container hidden by its own control (Type.isHidden): true, false or UNKNOWN; its page is not counted
    function propHidden(scope, def, ctx) {
        if (!hasControl(def.prop, "")) {
            return false;
        }
        var key = "p:" + def.prop.name;
        if (scope.busy[key]) {
            return UNKNOWN;
        }
        scope.busy[key] = true;
        var shown = controlShows(scope, def.prop, ctx);
        delete scope.busy[key];
        return shown === UNKNOWN ? UNKNOWN : !shown;
    }

    function pageHidden(scope, page, ctx) {
        if (!hasControl(page, "")) {
            return false;
        }
        var key = "g:" + scope.pages.indexOf(page);
        if (scope.busy[key]) {
            return UNKNOWN;
        }
        scope.busy[key] = true;
        var shown = controlShows(scope, page, ctx);
        delete scope.busy[key];
        return shown === UNKNOWN ? UNKNOWN : !shown;
    }

    // does a setting's or a page's control_field / control_value match? true, false or UNKNOWN
    function controlShows(scope, def, ctx) {
        var fields = String(def.control_field).split(";");
        var isRegex = typeof def.control_use_regex === "string" && def.control_use_regex.toLowerCase() === "true";
        var data = {};
        if (fields.length === 1) {
            var c = findControl(scope, fields[0], false, ctx);
            if (!c) {
                return UNKNOWN;
            }
            var hidden = controlFieldState(c, ctx);
            if (hidden === UNKNOWN) {
                return UNKNOWN;
            }
            if (hidden) {
                return false;
            }
            var v = valueOf(c.scope, c.def.prop, true);
            if (v === UNKNOWN) {
                return UNKNOWN;
            }
            data[c.def.prop.name] = v;
            // matches() pairs names and values by position, so only the first ";" part of control_value is used
            return matches(data, c.def.prop.name, def.control_value, isRegex);
        }
        for (var i = 0; i < fields.length; i++) {
            var m = findControl(scope, fields[i], true, ctx);
            if (!m) {
                return UNKNOWN;
            }
            var h = controlFieldState(m, ctx);
            if (h === UNKNOWN) {
                return UNKNOWN;
            }
            if (!h) {
                var mv = valueOf(m.scope, m.def.prop, true);
                if (mv === UNKNOWN) {
                    return UNKNOWN;
                }
                data[m.def.prop.name] = mv;
            }
        }
        return matches(data, def.control_field, def.control_value, isRegex);
    }

    // a control field's state: hidden (true), shown (false), or UNKNOWN when its page is hidden or cannot be decided
    function controlFieldState(c, ctx) {
        var ph = pageHidden(c.scope, c.def.page, ctx);
        if (ph !== false) {
            return UNKNOWN;
        }
        return propHidden(c.scope, c.def, ctx);
    }

    // the value Editor.getData saves for a setting, for the conditional required check: hidden settings are left out
    function savedData(scope, names, ctx) {
        var data = {};
        var list = String(names).split(";");
        for (var i = 0; i < list.length; i++) {
            var def = scope.byName[list[i]];
            if (!def) {
                continue;
            }
            var ph = pageHidden(scope, def.page, ctx), h = propHidden(scope, def, ctx);
            if (ph === UNKNOWN || h === UNKNOWN) {
                return UNKNOWN;
            }
            if (ph || h) {
                continue;
            }
            var v = valueOf(scope, def.prop, false);
            if (v === UNKNOWN) {
                return UNKNOWN;
            }
            data[list[i]] = v;
        }
        return data;
    }

    function isEmpty(prop, v) {
        var type = String(prop.type).toLowerCase();
        if (v === undefined || v === null) {
            return true;
        }
        if (Array.isArray(v)) {
            if (type === "elementmultiselect") {
                return v.filter(function (x) {
                    return isObject(x) && typeof x.className === "string" && x.className !== "";
                }).length === 0;
            }
            return v.length === 0;
        }
        if (typeof v === "object") {
            return false;
        }
        var s = String(v);
        if (has(TRIMMED_TYPES, type)) {
            s = s.trim();
        }
        if (s === "" || s === EMPTY_PASSWORD) {
            if (type === "selectbox" && s === "") {
                // the editor shows, and saves, the first option when no fixed option is ""
                var opts = staticOptions(prop);
                if (opts !== null && opts.indexOf("") < 0) {
                    return false;
                }
            }
            return true;
        }
        return false;
    }

    function elementSelectEmpty(v) {
        if (v === undefined || v === null) {
            return true;
        }
        if (typeof v === "string") {
            return v === "";
        }
        if (isObject(v)) {
            return v.className === undefined || v.className === null || v.className === "";
        }
        return false;
    }

    // is a nested plugin validated: its holder is a shown element select in a node that is itself validated
    function validated(entry, ctx, depth) {
        if (entry.topLevel) {
            return true;
        }
        if (depth > MAX_DEPTH) {
            return false;
        }
        var parentScope = scopeOf(ctx, entry.parent);
        if (!parentScope || !validated(entry.parent, ctx, depth + 1)) {
            return false;
        }
        var def = parentScope.byName[entry.holderKey];
        if (!def || typeof def.prop.type !== "string" ||
                !has(["elementselect", "elementmultiselect"], def.prop.type.toLowerCase())) {
            return false;
        }
        return pageHidden(parentScope, def.page, ctx) === false && propHidden(parentScope, def, ctx) === false;
    }

    function settingLabel(prop) {
        var label = prop.label !== undefined && prop.label !== null ? plainText(prop.label) : "";
        return label !== "" ? label : prop.name;
    }

    // the settings of one node that the editor would refuse to save empty
    function emptyRequired(scope, ctx) {
        var found = [];
        scope.pages.forEach(function (page) {
            if (!isObject(page) || !Array.isArray(page.properties) || pageHidden(scope, page, ctx) !== false) {
                return;
            }
            page.properties.forEach(function (prop) {
                if (!isObject(prop) || typeof prop.name !== "string" || prop.name === "" || typeof prop.type !== "string" ||
                        scope.byName[prop.name].prop !== prop) {
                    return;
                }
                var type = prop.type.toLowerCase();
                if (!has(CHECKED_TYPES, type) || propHidden(scope, scope.byName[prop.name], ctx) !== false) {
                    return;
                }
                if (prop.required !== undefined && typeof prop.required !== "string") {
                    return; // the editor throws on a non-string required
                }
                var required = typeof prop.required === "string" && prop.required.toLowerCase() === "true";
                var value = scope.entry.node.properties[prop.name];
                var def = defaultOf(scope, prop.name);
                if (type === "elementselect") {
                    var hasDefault = def !== null && !(isObject(def) && def.className === "");
                    if (required && !hasDefault && elementSelectEmpty(value)) {
                        found.push(prop);
                    }
                    return;
                }
                if (hasControl(prop, "required_validation_")) {
                    if (typeof prop.required_validation_control_use_regex !== "string") {
                        return; // the editor throws here before it checks anything
                    }
                    if (!required) {
                        var data = savedData(scope, prop.required_validation_control_field, ctx);
                        if (data === UNKNOWN) {
                            return;
                        }
                        var m = matches(data, prop.required_validation_control_field, prop.required_validation_control_value,
                            prop.required_validation_control_use_regex.toLowerCase() === "true");
                        if (m === UNKNOWN) {
                            return;
                        }
                        required = m;
                    }
                }
                if (required && def === null && isEmpty(prop, value)) {
                    found.push(prop);
                }
            });
        });
        return found;
    }

    // 2 a required setting left empty
    Engine.registerCommon("common.requiredEmpty", function (data, o, add, ctx) {
        if (!hasPalette(ctx)) {
            return;
        }
        collect(data).forEach(function (e) {
            var scope = scopeOf(ctx, e);
            if (!scope || !validated(e, ctx, 0)) {
                return;
            }
            emptyRequired(scope, ctx).forEach(function (prop) {
                var what = describe(ctx, e);
                if (!e.topLevel) {
                    var holder = scopeOf(ctx, e.parent).byName[e.holderKey].prop;
                    what = Engine.t("common.requiredEmpty.nested", "{0} ({1}) of {2}",
                        [paletteLabel(ctx, e.node.className), settingLabel(holder), describe(ctx, e.editorRoot)]);
                }
                add(issueFor(e, {severity: "warning",
                    message: Engine.t("common.requiredEmpty", "The setting \"{0}\" of {1} is required but empty.", [settingLabel(prop), what]),
                    fix: Engine.t("common.requiredEmpty.fix", "Open the properties of {0} and fill in \"{1}\".", [describe(ctx, e.editorRoot), settingLabel(prop)])}));
            });
        });
    });

    return Engine;
}));
