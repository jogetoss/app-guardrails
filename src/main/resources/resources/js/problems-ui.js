/*
 * App Guardrails: the Problems button, panel and canvas markers inside a builder. The checks run in the browser on
 * CustomBuilder.data (problems-engine.js), so nothing is sent to the server while editing.
 *
 * The button follows the builder's own lifecycle, not the page's: every change goes through CustomBuilder.update, and
 * every load, undo, redo, "apply JSON" and same-type switch goes through CustomBuilder.loadJson. Both are wrapped once.
 */
// a copy of this file that is already loaded is replaced: let go of its observer and handlers first. (The console's
// loadScript does not run a file twice, so a builder switch calls init again on the same object; init resets it.)
if (typeof BuilderProblemsUI !== "undefined" && BuilderProblemsUI && typeof BuilderProblemsUI.remove === "function") {
    BuilderProblemsUI.remove();
}
var BuilderProblemsUI = {
    TYPES: ["form", "datalist", "userview", "process", "app", "api", "agent", "code", "theme"],
    /* what a whole-definition issue belongs to */
    whole: function (builder) {
        return {
            form: BuilderProblems.t("ui.whole.form", "Form"), datalist: BuilderProblems.t("ui.whole.datalist", "List"),
            userview: BuilderProblems.t("ui.whole.userview", "UI"), process: BuilderProblems.t("ui.whole.process", "Package"),
            app: BuilderProblems.t("ui.whole.app", "App"), api: BuilderProblems.t("ui.whole.api", "API"),
            agent: BuilderProblems.t("ui.whole.agent", "AI Agent"), code: BuilderProblems.t("ui.whole.code", "Code"),
            theme: BuilderProblems.t("ui.whole.theme", "Theme")
        }[builder] || "";
    },
    builder: "form",
    list: [],
    lookup: null,
    overview: null,
    timer: null,
    /* bumped whenever the builder changes under us, so an answer that arrives late is dropped */
    gen: 0,

    /* forget everything about the builder shown before: the console keeps this object across builder switches */
    reset: function () {
        var self = BuilderProblemsUI;
        self.gen++;
        clearTimeout(self.timer);
        clearTimeout(self.markTimer);
        if (self.observer) {
            self.observer.disconnect();
        }
        self.observer = null;
        self.observed = null;
        self.closePanel(false);
        self.lookup = null;
        self.lookupBusy = false;
        self.overview = null;
        self.list = [];
        self.drawnSig = null;
    },

    /* the app the lookup belongs to */
    appKey: function () {
        return CustomBuilder.appId + "/" + CustomBuilder.appVersion;
    },

    init: function (type) {
        var self = BuilderProblemsUI;
        self.reset();
        // two quick switches can run an older switch's init last: trust the builder that is showing
        type = CustomBuilder.builderType || type;
        self.builder = type;
        self.appSeen = self.appKey();
        self.hook();
        self.ensureButton();
        self.loadLookup();
        // the App Composer page asks for the same scan; let it go first, so two first scans do not run together
        if (self.builder === "app") {
            var gen = self.gen;
            setTimeout(function () {
                if (BuilderProblemsUI.gen === gen) {
                    BuilderProblemsUI.loadOverview(true);
                }
            }, 2500);
        }
        // the Process Builder switches process by changing the URL hash, which neither updates nor loads the definition
        $(window).off("hashchange.bp").on("hashchange.bp", function () {
            BuilderProblemsUI.schedule();
        });
        self.refresh();
        // the plugin palette (a list's actions, for one) can finish loading after the builder opens, and the rules that
        // need it stay quiet until it has; look once more a little later
        var again = self.gen;
        setTimeout(function () {
            if (BuilderProblemsUI.gen === again) {
                BuilderProblemsUI.schedule();
            }
        }, 3000);
    },

    /* wrap the two functions every change to the definition goes through, once each */
    hook: function () {
        ["update", "loadJson"].forEach(function (name) {
            var original = CustomBuilder[name];
            if (typeof original !== "function" || original._bpWrapped) {
                return;
            }
            var wrapped = function () {
                var result = original.apply(this, arguments);
                BuilderProblemsUI.changed();
                return result;
            };
            wrapped._bpWrapped = true;
            CustomBuilder[name] = wrapped;
        });
    },

    /* the builder showing is one we check (CustomBuilder is replaced when the console switches builder type) */
    covered: function () {
        return BuilderProblemsUI.TYPES.indexOf(CustomBuilder.builderType) >= 0;
    },

    /* the definition changed, or another one was loaded: show, refresh or take the button away for a builder we don't cover */
    changed: function () {
        var self = BuilderProblemsUI, type = CustomBuilder.builderType;
        if (!self.covered()) {
            self.remove();
            return;
        }
        self.builder = type;
        // another app loaded in the same page (same builder type): its forms and lists are not the ones we looked up
        if (self.appSeen !== self.appKey()) {
            self.appSeen = self.appKey();
            self.lookup = null;
            self.overview = null;
            self.loadLookup();
        }
        self.ensureButton();
        self.schedule();
    },

    ensureButton: function () {
        var self = BuilderProblemsUI;
        if ($("#bp-btn").length || !$("#builderToolbar").length) {
            return;
        }
        var btn = $('<button class="btn btn-light" type="button" id="bp-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="bp-panel" title="" aria-label="">' +
                '<i class="las la-exclamation-triangle"></i></button>');
        btn.attr({title: BuilderProblems.t("ui.problems", "Problems"), "aria-label": BuilderProblems.t("ui.problems", "Problems")});
        // Bootstrap 4 (DX 8) spells the margin mr-3, Bootstrap 5 (DX 9) me-3
        var group = $('<div class="btn-group toolbar-group mr-3 me-3" role="group" id="bp-tools"></div>').append(btn);
        var anchor = $("#builderToolbar .advanced-tools-toogle");
        if (anchor.length) {
            anchor.before(group);
        } else {
            $("#builderToolbar").append(group);
        }
        btn.on("click", function (e) {
            e.stopPropagation();
            self.toggle();
        });
    },

    /* the app's other forms, lists and UIs, from the console's own option lists (the ones the builders' pickers use);
       until they arrive the rules that need them stay quiet. Process ids have no such list, so they stay null. */
    loadLookup: function () {
        var self = BuilderProblemsUI;
        if (!CustomBuilder.appId) {
            return;
        }
        var base = CustomBuilder.contextPath + "/web/json/console/app/" + CustomBuilder.appId + "/" + CustomBuilder.appVersion + "/";
        var key = self.appKey(), gen = self.gen;
        // stamped with the generation, so an answer for an earlier builder cannot free the flag of the current request
        var token = key + "#" + gen;
        if (self.lookupBusy === token) {
            return;
        }
        self.lookupBusy = token;
        var keys = {forms: "forms/options", datalists: "datalist/options", userviews: "userview/options"}, got = {}, pending = 3, failed = false;
        Object.keys(keys).forEach(function (k) {
            $.ajax({url: base + keys[k], dataType: "json", cache: false}).done(function (options) {
                var ids = {};
                (options || []).forEach(function (o) {
                    if (o && o.value) {
                        ids[o.value] = true;
                    }
                });
                got[k] = ids;
            }).fail(function () {
                failed = true;
            }).always(function () {
                if (--pending === 0) {
                    if (self.gen !== gen || self.appKey() !== key) {
                        // the builder or the app changed while this was on its way; the answer belongs to the old one
                        return;
                    }
                    self.lookupBusy = false;
                    // a partial lookup would report real forms as missing, so use it only when all three arrived
                    // a failed read keeps the lookup we already had for this app
                    if (!failed) {
                        self.lookup = {forms: got.forms, datalists: got.datalists, userviews: got.userviews, processes: null};
                    }
                    self.schedule();
                }
            });
        });
    },

    /* the App Composer's own scan of the whole app (the page asks for the same one, and the server keeps it until the app
       changes): used only on the App Composer page, to count the BeanShell scripts. No scan available (an edition
       without the overview tools) leaves the count unknown and that rule quiet. */
    loadOverview: function (retry) {
        var self = BuilderProblemsUI;
        if (self.builder !== "app" || !CustomBuilder.appId) {
            return;
        }
        var url = CustomBuilder.contextPath + "/web/json/console/app/" + CustomBuilder.appId + "/" + CustomBuilder.appVersion + "/builders/overview";
        var key = self.appKey(), gen = self.gen, stale = function () {
            return self.gen !== gen || self.appKey() !== key;
        };
        $.ajax({url: url, dataType: "json", cache: false}).done(function (items) {
            if (stale()) {
                return;
            }
            var n = 0, seen = false;
            Object.keys(items || {}).forEach(function (k) {
                ((items[k] && items[k].data) || []).forEach(function (d) {
                    if (d && /BeanShellOverviewTool$/.test(d.tool || "")) {
                        n++;
                        seen = true;
                    }
                });
            });
            // an answer with items but no BeanShell entry is a count of 0; no answer is unknown (null)
            self.overview = {beanshell: seen || Object.keys(items || {}).length > 0 ? n : null};
            self.schedule();
        }).fail(function () {
            if (stale()) {
                return;
            }
            self.overview = null;
            // the first scan of a big app can fail while the page's own request is writing it: once more later
            if (retry) {
                setTimeout(function () {
                    if (!stale()) {
                        self.loadOverview(false);
                    }
                }, 5000);
            }
            self.schedule();
        });
    },

    /* what the whole-app rules read */
    appData: function () {
        var self = BuilderProblemsUI, count = function (o) {
            return o ? Object.keys(o).length : null;
        };
        return {forms: count(self.lookup && self.lookup.forms), datalists: count(self.lookup && self.lookup.datalists),
            userviews: count(self.lookup && self.lookup.userviews), beanshell: self.overview ? self.overview.beanshell : null};
    },

    remove: function () {
        var self = BuilderProblemsUI;
        self.reset();
        $("#bp-tools").remove();
        $(window).off("hashchange.bp");
        // take the markers and their style out of the canvas frame
        try {
            var B = CustomBuilder.Builder;
            if (B && B.frameBody) {
                B.frameBody.find("[data-bp-problem]").removeAttr("data-bp-problem");
            }
            if (B && B.frameHead) {
                B.frameHead.find("#bp-canvas-style").remove();
            }
        } catch (e) {
            // the frame is already gone
        }
    },

    /* what only the browser knows: the plugins' settings, and the app's other definitions once loaded */
    context: function () {
        return {palette: CustomBuilder.paletteElements || null, lookup: BuilderProblemsUI.lookup || null};
    },

    /* a definition is loaded once it has content; the builder starts with {} */
    loaded: function () {
        if (BuilderProblemsUI.builder === "app") {
            return !!BuilderProblemsUI.lookup;
        }
        var d = CustomBuilder.data;
        return !!d && typeof d === "object" && Object.keys(d).length > 0;
    },

    schedule: function () {
        clearTimeout(BuilderProblemsUI.timer);
        BuilderProblemsUI.timer = setTimeout(BuilderProblemsUI.refresh, 250);
    },

    compute: function () {
        var self = BuilderProblemsUI;
        self.list = self.loaded() ? BuilderProblems.check(self.builder, self.builder === "app" ? self.appData() : CustomBuilder.data, null, self.context()) : [];
        return self.list;
    },

    /* what a developer has to look at: errors and warnings; infos are suggestions and are not counted */
    actionable: function (list) {
        return list.filter(function (i) {
            return i.severity === "error" || i.severity === "warning";
        });
    },

    refresh: function () {
        var self = BuilderProblemsUI;
        if (!$("#bp-btn").length) {
            return;
        }
        // a timer from a covered builder can fire after the console moved to one we do not check
        if (!self.covered()) {
            self.remove();
            return;
        }
        self.builder = CustomBuilder.builderType;
        self.watchCanvas();
        var all = self.compute(), todo = self.actionable(all);
        var errors = todo.filter(function (i) {
            return i.severity === "error";
        }).length;
        // icon only: its colour says there is something (amber for warnings, red for errors); the count is in the tooltip
        var warnings = todo.length - errors, parts = [];
        if (errors) {
            parts.push(errors === 1 ? BuilderProblems.t("ui.count.error.one", "{0} error", [errors])
                    : BuilderProblems.t("ui.count.error.many", "{0} errors", [errors]));
        }
        if (warnings) {
            parts.push(warnings === 1 ? BuilderProblems.t("ui.count.warning.one", "{0} warning", [warnings])
                    : BuilderProblems.t("ui.count.warning.many", "{0} warnings", [warnings]));
        }
        var label = parts.length ? BuilderProblems.t("ui.problemsCount", "Problems: {0}", [parts.join(BuilderProblems.t("ui.separator", ", "))])
                : BuilderProblems.t("ui.problems", "Problems");
        // the shape changes as well as the colour: triangle, or a circled cross for errors
        $("#bp-btn").toggleClass("bp-has-errors", errors > 0).toggleClass("bp-has-problems", todo.length > 0)
                .attr({title: label, "aria-label": label})
                .find("i").attr("class", errors > 0 ? "las la-times-circle" : "las la-exclamation-triangle");
        self.mark(todo);
        // redraw only when the list changed, so an open panel keeps its scroll position and focus while you edit
        var sig = JSON.stringify(self.list.map(function (i) {
            return [i.ruleId, i.severity, i.processId, i.elementId, i.elementName, i.occurrence, i.message, i.fix];
        }));
        if ($("#bp-panel").length) {
            self.bindFrame();
            if (sig !== self.drawnSig) {
                self.draw();
            }
        }
    },

    /* markers on the canvas: errors and warnings only. The style goes into the canvas frame itself, which is
       rebuilt whenever the canvas reloads, so it is checked each time. */
    mark: function (todo) {
        var self = BuilderProblemsUI, B = CustomBuilder.Builder, body = B && B.frameBody;
        if (!body || !B.frameHead) {
            return;
        }
        if (!B.frameHead.find("#bp-canvas-style").length) {
            B.frameHead.append('<style id="bp-canvas-style">' +
                    '[data-bp-problem="error"]{outline:2px solid #c62828 !important;outline-offset:-2px}' +
                    '[data-bp-problem="warning"]{outline:2px dashed #b45309 !important;outline-offset:-2px}</style>');
        }
        body.find("[data-bp-problem]").removeAttr("data-bp-problem");
        var index = null;
        todo.forEach(function (p) {
            if (!p.elementId) {
                return;
            }
            // one pass over the canvas for all issues, not one per issue
            index = index || self.index();
            var el = self.find(p, index);
            // an error mark is never replaced by a warning on the same element
            if (el.length && el.attr("data-bp-problem") !== "error") {
                el.attr("data-bp-problem", p.severity);
            }
        });
    },

    /* the canvas draws its elements asynchronously (templates are fetched), so marks set right after a change can land
       before the elements exist or be replaced: watch the canvas and mark again when it changes. Only child changes are
       watched, never attributes, so marking does not trigger itself. */
    watchCanvas: function () {
        var self = BuilderProblemsUI, B = CustomBuilder.Builder, body = B && B.frameBody && B.frameBody[0];
        if (typeof MutationObserver === "undefined" || !body || self.observed === body) {
            return;
        }
        if (self.observer) {
            self.observer.disconnect();
        }
        self.observed = body;
        self.observer = new MutationObserver(function () {
            BuilderProblemsUI.markSoon();
        });
        self.observer.observe(body, {childList: true, subtree: true});
    },

    markSoon: function () {
        var self = BuilderProblemsUI;
        clearTimeout(self.markTimer);
        self.markTimer = setTimeout(function () {
            if (self.covered()) {
                self.mark(self.actionable(self.list));
            }
        }, 150);
    },

    /* the process on the canvas, or null where there is no such thing */
    currentProcess: function () {
        try {
            return ProcessBuilder.currentProcessData.properties.id;
        } catch (e) {
            return null;
        }
    },

    /* the canvas element of an issue: the nth one with that id, so elements sharing an id can be told apart; in the
       Process Builder only issues of the process on the canvas have an element there (ids repeat across processes) */
    find: function (p, index) {
        var body = CustomBuilder.Builder && CustomBuilder.Builder.frameBody;
        if (!body || !p.elementId) {
            return $();
        }
        var cur = BuilderProblemsUI.currentProcess();
        if (p.processId && cur !== null && p.processId !== cur) {
            return $();
        }
        var all = (index || BuilderProblemsUI.index())[String(p.elementId)] || [];
        return all[p.occurrence || 0] ? $(all[p.occurrence || 0]) : $();
    },

    /* the canvas elements by their id, in document order */
    index: function () {
        var map = {}, body = CustomBuilder.Builder && CustomBuilder.Builder.frameBody;
        if (body) {
            body.find("[data-cbuilder-id]").each(function () {
                var id = String(this.getAttribute("data-cbuilder-id"));
                (map[id] = map[id] || []).push(this);
            });
        }
        return map;
    },

    toggle: function () {
        var self = BuilderProblemsUI;
        if (!self.covered()) {
            self.remove();
            return;
        }
        if ($("#bp-panel").length) {
            self.closePanel(true);
            return;
        }
        self.loadLookup();
        self.loadOverview(false);
        $("body").append('<div id="bp-panel" role="dialog" tabindex="-1"></div>');
        $("#bp-panel").attr("aria-label", BuilderProblems.t("ui.problems", "Problems"));
        $("#bp-btn").attr("aria-expanded", "true");
        self.compute();
        self.draw();
        $("#bp-panel").focus();
        // a click outside the panel closes it, and so does Escape. The canvas frame is another document and its own
        // handlers stop clicks from bubbling, so there it is listened for in the capture phase.
        self.outside = function (e) {
            var inside = $(e.target).closest("#bp-panel, #bp-btn").length > 0;
            if (e.type === "keydown") {
                if (e.key === "Escape" || e.keyCode === 27) {
                    // focus goes back to the button only when it was in the panel; Escape typed elsewhere keeps its focus
                    self.closePanel(inside || $(document.activeElement).closest("#bp-panel").length > 0);
                }
            } else if (!inside) {
                self.closePanel(false);
            }
        };
        $(document).on("click.bp keydown.bp", self.outside);
        $(window).on("resize.bp", self.place);
        self.bindFrame();
    },

    /* the canvas frame's document; a reload of the canvas replaces it, so this is checked on every refresh */
    bindFrame: function () {
        var self = BuilderProblemsUI, doc = null;
        try {
            doc = CustomBuilder.Builder.iframe.contentDocument;
        } catch (e) {
            doc = null;
        }
        if (doc === self.frameDoc) {
            return;
        }
        self.unbindFrame();
        if (doc && self.outside) {
            ["mousedown", "keydown"].forEach(function (type) {
                doc.addEventListener(type, self.outside, true);
            });
            self.frameDoc = doc;
        }
    },

    unbindFrame: function () {
        var self = BuilderProblemsUI, doc = self.frameDoc;
        if (doc) {
            try {
                ["mousedown", "keydown"].forEach(function (type) {
                    doc.removeEventListener(type, self.outside, true);
                });
            } catch (e) {
                // the frame is already gone
            }
        }
        self.frameDoc = null;
    },

    closePanel: function (focusButton) {
        var self = BuilderProblemsUI;
        $("#bp-panel").remove();
        self.drawnSig = null;
        $(document).off("click.bp keydown.bp");
        $(window).off("resize.bp");
        self.unbindFrame();
        self.outside = null;
        $("#bp-btn").attr("aria-expanded", "false");
        if (focusButton) {
            $("#bp-btn").focus();
        }
    },

    /* under the button, kept on screen; mirrored in a right-to-left console */
    place: function () {
        var pop = $("#bp-panel"), btn = $("#bp-btn")[0];
        if (!pop.length || !btn) {
            return;
        }
        var at = btn.getBoundingClientRect();
        if (!at.width && !at.height) {
            return;
        }
        var w = pop.outerWidth(), rtl = $("body").css("direction") === "rtl";
        var left = rtl ? at.right - w : at.left;
        pop.css({top: at.bottom + 6, left: Math.max(8, Math.min(left, window.innerWidth - w - 8)),
            maxHeight: Math.max(120, Math.min(window.innerHeight * 0.6, window.innerHeight - at.bottom - 14))});
    },

    row: function (p) {
        var self = BuilderProblemsUI;
        // a row that names an element is a button; one that does not is plain text (a disabled button is greyed out and unreachable)
        var li = $(p.elementId ? '<li><button type="button" class="bp-row"><i class="las" aria-hidden="true"></i><span><small></small><b></b><em></em></span></button></li>'
                : '<li><div class="bp-row"><i class="las" aria-hidden="true"></i><span><small></small><b></b><em></em></span></div></li>');
        var icon = {error: "la-times-circle bp-error", warning: "la-exclamation-circle bp-warning"}[p.severity] || "la-info-circle bp-info";
        li.find("i").addClass(icon);
        // whole-definition issues have no element: name what they belong to
        var where = (p.processId ? p.processId + " / " : "") + (p.elementId ? (p.elementName || p.elementId) : self.whole(self.builder));
        li.find("small").text(where).attr("title", p.elementName ? p.elementId : null);
        li.find("b").text(p.message).prepend($('<span class="bp-sr"></span>').text(
                p.severity === "error" ? BuilderProblems.t("ui.severity.error", "Error: ")
                : p.severity === "warning" ? BuilderProblems.t("ui.severity.warning", "Warning: ") : BuilderProblems.t("ui.severity.info", "Suggestion: ")));
        li.find("em").text(p.fix || "").prop("hidden", !p.fix);
        if (p.elementId) {
            li.find("button").data("bpKey", [p.ruleId, p.processId, p.elementId, p.occurrence, p.message].join("|")).on("click", function () {
                self.show(p);
            });
        }
        return li;
    },

    draw: function () {
        var self = BuilderProblemsUI, pop = $("#bp-panel");
        // keep where the reader was: scroll, the open suggestions and the focused row
        var top = pop.scrollTop(), open = pop.find("details").prop("open"), active = document.activeElement;
        var focused = $(active).closest("#bp-panel").length ? (active.tagName === "SUMMARY" ? "summary" : $(active).data("bpKey")) : null;
        pop.empty();
        self.drawnSig = JSON.stringify(self.list.map(function (i) {
            return [i.ruleId, i.severity, i.processId, i.elementId, i.elementName, i.occurrence, i.message, i.fix];
        }));
        var todo = self.actionable(self.list), tips = self.list.filter(function (i) {
            return todo.indexOf(i) < 0;
        });
        var place = function () {
            self.place();
            pop.scrollTop(top);
            if (focused) {
                var target = focused === "summary" ? pop.find("summary") : pop.find("button.bp-row").filter(function () {
                    return $(this).data("bpKey") === focused;
                });
                if (target.length && target[0].focus) {
                    target[0].focus({preventScroll: true});
                }
            }
        };
        if (todo.length === 0 && tips.length === 0) {
            pop.append('<p class="bp-none"><i class="las la-check-circle"></i> <span></span></p>').find("span").text(BuilderProblems.t("ui.none", "No problems found."));
            place();
            return;
        }
        if (todo.length === 0) {
            pop.append('<p class="bp-none"><i class="las la-check-circle"></i> <span></span></p>').find("span").text(BuilderProblems.t("ui.noneOnlySuggestions", "No problems found, only suggestions."));
        } else {
            var ul = $("<ul></ul>");
            todo.forEach(function (p) {
                ul.append(self.row(p));
            });
            pop.append(ul);
        }
        if (tips.length) {
            var details = $('<details class="bp-tips"><summary></summary><ul></ul></details>');
            details.find("summary").text(BuilderProblems.t("ui.suggestions", "Suggestions ({0})", [tips.length]));
            details.prop("open", !!open);
            tips.forEach(function (p) {
                details.find("ul").append(self.row(p));
            });
            pop.append(details);
        }
        place();
    },

    /* DX 9's Process Builder (LogicFlow) names a lane laneID_<participant> and the pool poolID_<process>; activities and
       transitions keep their own ids. The rules report the bare id, so find the id the canvas knows, and say nothing
       when there is none (an unknown id would make the builder open the settings of whatever was selected before). */
    lfId: function (p) {
        var lf = ProcessBuilder.lf, id = String(p.elementId), candidates = [id, "laneID_" + id, "poolID_" + id];
        if (!lf || typeof lf.getModelById !== "function") {
            return /Participant$/.test(p.ruleId || "") ? "laneID_" + id : id;
        }
        for (var i = 0; i < candidates.length; i++) {
            try {
                if (lf.getModelById(candidates[i])) {
                    return candidates[i];
                }
            } catch (e) {
                // not a node or edge of this process
            }
        }
        return null;
    },

    /* the element selected and in view, its settings open */
    show: function (p) {
        var self = BuilderProblemsUI, B = CustomBuilder.Builder, cur = self.currentProcess();
        var nine = typeof ProcessBuilder !== "undefined" && typeof ProcessBuilder.selectElementById === "function";
        // the API Builder draws its own canvas (not in the frame): its elements are the ones with the id, and its edit button opens the settings
        if (self.builder === "api" && p.elementId) {
            var found = document.getElementById(p.elementId);
            // only an element of the API canvas that has been drawn (one whose plugin is missing is not)
            var apiEl = $(found && found.dom && $(found).closest("#builder_canvas").length ? found : []);
            if (apiEl.length && typeof ApiBuilder !== "undefined" && typeof ApiBuilder.showProperties === "function") {
                apiEl[0].scrollIntoView({block: "center"});
                ApiBuilder.showProperties(apiEl);
            }
            return;
        }
        var select = function () {
            var el = self.find(p);
            if (!el.length) {
                return;
            }
            var win = B.iframe.contentWindow;
            win.scrollTo(0, Math.max(0, el[0].getBoundingClientRect().top + win.pageYOffset - 80));
            B.selectNodeAndShowProperties(el, false, true);
        };
        // another process of the package: open it first (the Process Builder keeps the process id in the URL hash)
        if (p.processId && cur !== null && p.processId !== cur) {
            if (nine) {
                // DX 9 selects ProcessBuilder.preSelect once the process has been drawn
                ProcessBuilder.preSelect = /Participant$/.test(p.ruleId || "") ? "laneID_" + p.elementId : p.elementId;
                window.location.hash = p.processId;
            } else {
                window.location.hash = p.processId;
                setTimeout(select, 800);
            }
            return;
        }
        // DX 9's Process Builder draws its canvas itself (not in the frame), so there is no element to find: ask it
        if (self.builder === "process" && !self.find(p).length && nine) {
            var id = self.lfId(p);
            if (id !== null) {
                try {
                    ProcessBuilder.selectElementById(id);
                } catch (e) {
                    // the element is not on this canvas
                }
            }
            return;
        }
        select();
    }
};
