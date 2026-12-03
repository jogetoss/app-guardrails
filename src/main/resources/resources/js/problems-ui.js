/*
 * App Guardrails: the Problems button, panel and canvas markers inside a builder. The checks run in the browser on
 * CustomBuilder.data (problems-engine.js), so nothing is sent to the server while editing.
 *
 * The button follows the builder's own lifecycle, not the page's: every change goes through CustomBuilder.update, and
 * every load, undo, redo, "apply JSON" and same-type switch goes through CustomBuilder.loadJson. Both are wrapped once.
 */
// the console runs this file again on every builder switch: let go of the previous copy's observer and handlers first
if (typeof BuilderProblemsUI !== "undefined" && BuilderProblemsUI && typeof BuilderProblemsUI.remove === "function") {
    BuilderProblemsUI.remove();
}
var BuilderProblemsUI = {
    TYPES: ["form", "datalist", "userview", "process", "app"],
    WHOLE: {form: "Form", datalist: "List", userview: "UI", process: "Package", app: "App"},
    builder: "form",
    list: [],
    lookup: null,
    overview: null,
    timer: null,

    init: function (type) {
        var self = BuilderProblemsUI;
        self.builder = type;
        self.hook();
        self.ensureButton();
        self.loadLookup();
        // the App Composer page asks for the same scan; let it go first, so two first scans do not run together
        if (self.builder === "app") {
            setTimeout(function () {
                BuilderProblemsUI.loadOverview(true);
            }, 2500);
        }
        // the Process Builder switches process by changing the URL hash, which neither updates nor loads the definition
        $(window).off("hashchange.bp").on("hashchange.bp", function () {
            BuilderProblemsUI.schedule();
        });
        self.refresh();
        // the plugin palette (a list's actions, for one) can finish loading after the builder opens, and the rules that
        // need it stay quiet until it has; look once more a little later
        setTimeout(self.schedule, 3000);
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
        self.ensureButton();
        self.schedule();
    },

    ensureButton: function () {
        var self = BuilderProblemsUI;
        if ($("#bp-btn").length || !$("#builderToolbar").length) {
            return;
        }
        var btn = $('<button class="btn btn-light" type="button" id="bp-btn" aria-haspopup="dialog">' +
                '<i class="las la-exclamation-triangle"></i> <span class="bp-label"></span><b class="bp-count" hidden></b></button>');
        btn.find(".bp-label").text("Problems");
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
                    // a partial lookup would report real forms as missing, so use it only when all three arrived
                    self.lookup = failed ? null : {forms: got.forms, datalists: got.datalists, userviews: got.userviews, processes: null};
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
        $.ajax({url: url, dataType: "json", cache: false}).done(function (items) {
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
            self.overview = null;
            // the first scan of a big app can fail while the page's own request is writing it: once more later
            if (retry) {
                setTimeout(function () {
                    if (BuilderProblemsUI === self) {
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
        clearTimeout(self.timer);
        clearTimeout(self.markTimer);
        if (self.observer) {
            self.observer.disconnect();
        }
        self.observer = null;
        self.observed = null;
        $("#bp-tools, #bp-panel").remove();
        $(document).off("click.bp");
        $(window).off("hashchange.bp");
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
        $("#bp-btn").toggleClass("bp-has-errors", errors > 0).toggleClass("bp-has-problems", todo.length > 0)
                .find(".bp-count").text(todo.length).prop("hidden", todo.length === 0);
        self.mark(todo);
        if ($("#bp-panel").length) {
            self.draw();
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
                    '[data-bp-problem="warning"]{outline:2px dashed #d98a00 !important;outline-offset:-2px}</style>');
        }
        body.find("[data-bp-problem]").removeAttr("data-bp-problem");
        todo.forEach(function (p) {
            if (!p.elementId) {
                return;
            }
            var el = self.find(p);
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
    find: function (p) {
        var body = CustomBuilder.Builder && CustomBuilder.Builder.frameBody;
        if (!body || !p.elementId) {
            return $();
        }
        var cur = BuilderProblemsUI.currentProcess();
        if (p.processId && cur !== null && p.processId !== cur) {
            return $();
        }
        var all = body.find("[data-cbuilder-id]").filter(function () {
            return String($(this).attr("data-cbuilder-id")) === String(p.elementId);
        });
        return all.eq(p.occurrence || 0);
    },

    toggle: function () {
        var self = BuilderProblemsUI;
        if (!self.covered()) {
            self.remove();
            return;
        }
        if ($("#bp-panel").length) {
            $("#bp-panel").remove();
            $(document).off("click.bp");
            return;
        }
        self.loadLookup();
        self.loadOverview(false);
        $("body").append('<div id="bp-panel" role="dialog" aria-label="Problems"></div>');
        self.compute();
        self.draw();
        $(document).on("click.bp", function (e) {
            if (!$(e.target).closest("#bp-panel, #bp-btn").length) {
                $("#bp-panel").remove();
                $(document).off("click.bp");
            }
        });
    },

    row: function (p) {
        var self = BuilderProblemsUI;
        var li = $('<li><button type="button"><i class="las"></i><span><small></small><b></b><em></em></span></button></li>');
        var icon = {error: "la-times-circle bp-error", warning: "la-exclamation-circle bp-warning"}[p.severity] || "la-info-circle bp-info";
        li.find("i").addClass(icon);
        // whole-definition issues have no element: name what they belong to
        var where = (p.processId ? p.processId + " › " : "") + (p.elementId ? p.elementId : self.WHOLE[self.builder] || "");
        li.find("small").text(where);
        li.find("b").text(p.message);
        li.find("em").text(p.fix || "").prop("hidden", !p.fix);
        li.find("button").prop("disabled", !p.elementId).on("click", function () {
            self.show(p);
        });
        return li;
    },

    draw: function () {
        var self = BuilderProblemsUI, pop = $("#bp-panel").empty();
        var todo = self.actionable(self.list), tips = self.list.filter(function (i) {
            return todo.indexOf(i) < 0;
        });
        var at = $("#bp-btn")[0].getBoundingClientRect();
        var place = function () {
            var w = pop.outerWidth();
            pop.css({top: at.bottom + 6, left: Math.max(8, Math.min(at.left, window.innerWidth - w - 8)),
                maxHeight: Math.max(120, Math.min(window.innerHeight * 0.6, window.innerHeight - at.bottom - 14))});
        };
        if (todo.length === 0 && tips.length === 0) {
            pop.append('<p class="bp-none"><i class="las la-check-circle"></i> <span></span></p>').find("span").text("No problems found.");
            place();
            return;
        }
        if (todo.length === 0) {
            pop.append('<p class="bp-none"><i class="las la-check-circle"></i> <span></span></p>').find("span").text("No problems found, only suggestions.");
        } else {
            var ul = $("<ul></ul>");
            todo.forEach(function (p) {
                ul.append(self.row(p));
            });
            pop.append(ul);
        }
        if (tips.length) {
            var details = $('<details class="bp-tips"><summary></summary><ul></ul></details>');
            details.find("summary").text("Suggestions (" + tips.length + ")");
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
