# App Guardrails

Guardrails for app builders: warns developers, while they build, about things that cause errors, security holes or poor performance. Internally the checks are called problems, so the toolbar button, `BuilderProblems` script object and `bp-` CSS ids keep that name.

Shows what to fix, and where, while you edit a builder. A **Problems** button in the toolbar of the Form, List, UI
and Process builders (and the API, AI Agent, Code and Theme builders, see below) lists the issues in the definition you are editing. Click an issue to select the element.
Elements with an issue get a marker on the canvas. The list updates 250 ms after each change, and after a load, undo, redo or switching to another item.

On DX 9 the Process Builder draws its own canvas: its issues are listed and clicking one selects the element through the
Process Builder, but canvas markers are drawn only where the canvas is the editing frame (DX 8.2 and the other builders).

The checks run in the browser, on the definition being edited, including unsaved changes. Nothing is sent to the
server while you edit. The only requests are three reads of the app's form, list and UI option lists (the ones the
builders' own pickers use), when the builder opens and when you open the panel, so references to other definitions can
be checked.

An element with a generated ID (a UUID, as most UI menus have) is listed by its Custom ID, or else its label, and the full ID shows when you hover over the name.

Requires Joget DX 8.2 or later (the Configure form needs an 8.2 build from 25 March 2025 or newer, where `SystemConfigurablePlugin` was added). One jar for all lines: it imports `javax.servlet`, which DX 9 migrates on install.
Report Builder keeps its own Problems button and panel (page break outside the Body, empty Columns and so on). App Guardrails adds no button there: it loads its general rules, and the Report Builder shows their findings in its own list (secrets, hash variables in HTML, risky script), in the same colours and icons.

## What it checks

Severity: **error** will break or lose data, **warning** is likely a mistake, **info** is a suggestion. The toolbar button is an icon: it turns amber for warnings and red (with a different shape) for errors, and its tooltip gives the counts. The counts cover
errors and warnings; suggestions are listed under their own heading in the panel. Only errors and warnings are marked on
the canvas.

### All builders

| Rule | Severity | What it finds |
|---|---|---|
| `common.missingPlugin` | error | An element whose plugin is not installed |
| `common.requiredEmpty` | warning | A required plugin setting left empty, judged as the property editor does (show/hide rules, conditional required, defaults) |
| `security.hardcodedSecret` | error | A key, token, private key or password typed into the design. The value is never shown in the message |
| `security.sqlHashVariable` | error / warning / info | A hash variable in SQL outside quotes, or `?sql` used outside single quotes (error when the value comes from the page address, else warning). Inside quotes without `?sql` is a warning for page-address values and an info otherwise, because newer 8.2 and 9.2 builds escape it by default and older ones do not |
| `security.htmlHashVariable` | error / warning | A hash variable in an HTML email without `?html`, or in browser code (script, event attribute, theme JS) |
| `security.noescape` | error / warning | `?noescape` on a hash variable |
| `security.plainHttp` | warning | `http://` in a plugin that connects somewhere (not localhost) |
| `security.scriptRisk` | error / warning | `Runtime.exec` or `ProcessBuilder`, `eval` of request input, SQL joined to a request parameter, a bare `#requestParam#` in BeanShell |
| `common.beanshellUnclosedConnection` | warning | A Connection, Statement or ResultSet in a BeanShell script that is not closed in a `finally` block (or a try-with-resources). Says whether it leaks the connection or only the statement or result set |
| `common.beanshellLongRunning` | warning | BeanShell code that tends to run long: `Thread.sleep`, a loop with no end, a loop of a million or more, a database or HTTP call inside a loop, an HTTP call with no timeout. The browser cannot time a script, so it reports these causes |
| `common.beanshellTooLong` | warning | A BeanShell script with more than 100 lines of code (comments and blank lines not counted) |

| `common.tooManyBeanshell` | warning | More than 10 BeanShell scripts in one form, list, UI or package. Reported once, with the count |

The BeanShell rules apply to a script property (`script`, or a name ending in `Script`) of a plugin whose class name contains "BeanShell", as the App Composer's own BeanShell overview decides; JavaScript properties of other plugins are not checked by them. They read the script text by pattern, ignoring comments and text in quotes, and say the line they found it on. They are guesses to check, not proof.

### App Composer (whole app)

The Problems button also appears on the App Composer page. It warns when the app is large, using the app's own lists and
the App Composer's overview scan (the same one the page already requests; the server keeps it until the app changes).
Warnings only: a big app is allowed, it just costs more to build, load and look after.

| Rule | Warns above | What it finds |
|---|---|---|
| `app.tooManyForms` | 100 | Forms in the app |
| `app.tooManyLists` | 100 | Lists in the app |
| `app.tooManyUserviews` | 20 | UIs in the app |
| `app.tooManyBeanshell` | 50 | BeanShell scripts and `#beanshell.…#` uses in the app. Needs the overview scan (Enterprise); without it this rule stays quiet |

Change a limit with `BuilderProblems.configure({app: {maxForms: 100, maxLists: 100, maxUserviews: 20, maxBeanshell: 50}})`
(a limit of 0 flags any). These rows name no element, so they are not clickable.

### Form Builder

A field with the ID `abc` is stored in the column `c_abc` of the table `app_fd_<table name>`.

| Rule | Severity | What it finds |
|---|---|---|
| `form.columnNameTooLong` | error / warning | `c_` plus the field ID is longer than the database allows (error above 63, warning above 50) |
| `form.tableNameTooLong` | error / warning | `app_fd_` plus the table name is too long (same limits) |
| `form.badIdCharacters` | error / warning | An ID with spaces, dots or accents (error), or a hyphen (warning) |
| `form.rewrittenId` | warning / info | An ID that starts with a digit (warning; all lines), or is `class`, `true`, `false` or `null` (info; DX 9 and later). The column is still `c_<id>`, but the platform reads and writes the value under the property name `t__<id>`, which custom queries and scripts can trip on |
| `form.builtInColumn` | info | An ID that is already a column of every table (`dateCreated`, `dateModified`, `createdBy`, `createdByName`, `modifiedBy`, `modifiedByName`). A field called `id` is the normal way to show the record id and is not reported |
| `form.caseOnlyDuplicate` | error | IDs that differ only by case: one column on MySQL and MariaDB |
| `form.duplicateId` | error / warning | The same ID on two fields that store a value. A warning when each sits in a section shown for a different value, a common pattern. Sections, custom HTML and buttons are not counted |
| `form.idSameAsForm` | warning | An element with the same ID as the form |
| `form.tooManyColumns` | warning above 80, error above 150 | Too many fields in one table (this form only) |
| `form.uploadUnrestricted` | warning | A file or image upload with neither a maximum size nor a file-type list |
| `form.noOptions` | warning | A select box, radio or check box with no options and no options binder |
| `form.inlineOptionsNoBinder` | info | 10 or more typed-in options and no options binder |
| `form.namingConvention` | info | A table name or field ID that is not lower-case snake_case |
| `form.missingTarget` | error | A subform, grid or options binder pointing at a form or list that does not exist |

Buttons, sections, columns, subforms, grids and custom HTML do not count as columns.
The identifier limit (63) is the lowest of the supported databases: PostgreSQL 63, MySQL and MariaDB 64.

### List Builder

| Rule | Severity | What it finds |
|---|---|---|
| `datalist.noBinder` | warning | No binder chosen |
| `datalist.noColumns` | warning | A binder but no columns |
| `datalist.duplicateColumnId` | error / info | Two columns with the same ID (error), or the same field shown twice (info) |
| `datalist.tooManyColumns` | warning | More than 12 visible columns |
| `datalist.textFilterLike` | info | A text filter that can only run an unindexed `LIKE '%x%'` |
| `datalist.unboundedSql` | warning / info | A filter's JDBC options binder with no row limit, or `SELECT *` |
| `datalist.missingTarget` | error | A binder, action, formatter or filter pointing at a form or list that does not exist |

### UI Builder

| Rule | Severity | What it finds |
|---|---|---|
| `userview.noPermission` | warning | The UI has no permission at all, so anyone can open it. An explicit Anonymous permission is a decision and is not flagged |
| `userview.duplicateMenuId` | error | Two menus with the same ID |
| `userview.autogeneratedMenuId` | info | A menu with no Custom ID |
| `userview.missingTarget` | error | A form, list, process or inbox menu pointing at something that does not exist |
| `userview.emptyCategory` | info | A category with no menus |
| `userview.noMenus` | info | A UI with no menus |

### Process Builder

The rules read the whole package, so they cover every process in it.

| Rule | Severity | What it finds |
|---|---|---|
| `process.unmappedHumanTask` | warning | A human task with no form mapped, or a form that does not exist |
| `process.unmappedTool` | warning | A tool activity with no plugin mapped |
| `process.unmappedParticipant` | warning | A participant that performs human tasks and has no mapping |
| `process.hardcodedParticipant` | info | A participant mapped to a fixed user |
| `process.genericParticipant` | info | A participant still named "Participant N" |
| `process.missingDeadline` | info | Human tasks but no deadline anywhere |
| `process.undeclaredVariable` | warning | `#variable.x#` where no process declares `x` |
| `process.missingSubProcess` | error | A sub-flow calling a process that is not in the package |
| `process.tooManyVariables` | info | More than 20 workflow variables in a process |

Process ids have no option list, so a UI menu that runs or shows a process is not checked for a missing process.
Graph structure (transitions, start) and missing plugins in the process are already checked by Joget itself.

### Switched off until you ask

These are accurate but fire on most apps that ship with Joget, so they are off by default:
`form.namingConvention`, `datalist.textFilterLike`, `userview.autogeneratedMenuId`, `process.missingDeadline`.
Turn one on under Configure (see Settings), or with `BuilderProblems.configure({form: {enabledRules: ["form.namingConvention"]}})`. `disabledRules` switches more rules off (it adds to this list), and settings under `"*"` reach the all-builder rules, e.g. `configure({"*": {disabledRules: ["security.plainHttp"]}})`.

Notes on the settings: a later `configure` call for the same builder replaces the lists of an earlier one (including the lists
saved under Configure); `enabledRules` always wins over `disabledRules`; a call from script does not persist across page
loads, so make it from a script that loads with the builder, or use the Configure form.

### API, AI Agent, Code and Theme builders

These builders get the rules that apply to every builder (the table at the top), and nothing builder-specific yet.

| Builder | What is checked |
|---|---|
| API Builder | Every API element: a plugin that is not installed (error), required settings left empty, secrets, plain `http://`. Clicking an issue opens that element's settings (not for a missing plugin: that element is not drawn) |
| AI Agent Builder | Tasks and the tools, prompts and services in them: required settings left empty, secrets, plain `http://`. Clicking an issue selects the element on the canvas. A setting of the agent itself (such as the model's API key) is listed but not clickable |
| Code Builder | The script. When the language is BeanShell it gets the BeanShell rules (unclosed connections, long running, too long) with the line number, and the risky-code checks; a script in any other language is checked for secrets only. The rows are not clickable |
| Theme Builder | Secrets typed into the theme. There is little else to check in a theme |

Elements are not marked on the canvas of the API Builder, which draws its own. The API, AI Agent and Code builders are
Marketplace plugins; the checks apply wherever they are installed.

### Not covered yet

Forms that share a table, a changed field ID on a form that already has data, and the Email Template builder. A server-side "Check app" is not needed for the BeanShell count, which reads the App Composer's own scan.

## Settings

An administrator sets them under **Settings > Manage Plugins > Configurable Plugins > App Guardrails**. The values are
system-wide (every app), saved with the plugin's other system settings, and read each time a builder page loads.

The form has three pages.

| Page | What it does |
|---|---|
| Switch on | Rules that are off until asked for (`form.namingConvention`, `datalist.textFilterLike`, `userview.autogeneratedMenuId`, `process.missingDeadline`) |
| Switch off | Any rule, in every builder, in one list per group (form, list, UI, process, app, security, all builders). A rule ticked here and under Switch on stays on |
| Limits | Fields in a form table (warning 80, error 150), typed-in options (10), ID length (50), visible list columns (12), workflow variables (20), BeanShell script lines (100), loop count (1000000) and scripts (10), forms, lists, UIs and BeanShell scripts in an app (100, 100, 20, 50), findings shown per security rule (20). An empty field keeps the default |

Each rule shows its severity and a short phrase, taken from the rule tables above (the first clause of the description). The
form and its English labels are generated from the rules (`node scripts/properties.js` writes
`src/main/resources/properties/appGuardrails.json` and `messages/appGuardrailsConfig.properties`), and a test fails when they
are out of date or a rule has no README row. The labels are translated in `messages/appGuardrailsConfig_<locale>.properties`
for the same languages as the rule messages; after changing the README or a rule, regenerate, then translate the new or
changed keys. `mvn test` runs the JavaScript tests too (it needs `node`; the test is skipped without it).

For a developer, the same settings can be changed in script with
`BuilderProblems.configure({form: {columnCountWarn: 80, columnCountError: 150}})` and
`BuilderProblems.configure({beanshell: {maxLines: 100, loopCountLimit: 1000000, maxScripts: 10}})`. Saved settings are applied
when the builder page has finished loading, so call `configure` from script after the Problems button has appeared; an
earlier call is replaced by the saved lists. A saved change shows in a builder after its page is reloaded, and on a cloud
server it applies to the tenant that saved it. A warning level that is not below the error level is ignored.

## Languages

The button, the panel and every message follow the console language. Shipped: Arabic, Hungarian, Korean, Malay, Thai,
Simplified Chinese and Traditional Chinese (the languages the console itself ships); any other language shows English.
The texts are in `src/main/resources/messages/appGuardrails_<locale>.properties`. To add a language, copy
`appGuardrails.properties` to `appGuardrails_<locale>.properties` (for example `_ja`), translate the values (keep every `{0}`, `{1}`;
write non-ASCII as `\uXXXX`), and run the tests, which check keys, placeholders and encoding. A key left out shows English.
Only the displayed text is translated: rule ids, settings and the `BuilderProblems.configure` options stay English.

## Development

- Rules are plain JavaScript in `src/main/resources/resources/js/` and register with `BuilderProblems.register`
  (one builder) or `BuilderProblems.registerCommon` (every builder).
- Messages: each text is written once, in the script, as `Engine.t("rule.key", "English with {0}", [args])` (`BuilderProblems.t` in `problems-ui.js`).
  `node scripts/messages.js` regenerates `appGuardrails.properties` from those calls; run it after adding or changing one.
  A new message needs a translation in each language file, or it shows English there.
- Tests: `node --test src/test/js/*.test.js`; `mvn test` runs them too when `node` is installed.
- Build: `mvn package` (Java 11 target).
- Install the jar from `target/` in the plugin manager.

# Getting Help

JogetOSS is a community-led team for open source software related to the [Joget](https://www.joget.org) no-code/low-code application platform.
Projects under JogetOSS are community-driven and community-supported.
To obtain support, ask questions, get answers and help others, please participate in the [Community Q&A](https://answers.joget.org/).

# Contributing

This project welcomes contributions and suggestions, please open an issue or create a pull request.

Please note that all interactions fall under our [Code of Conduct](https://github.com/jogetoss/repo-template/blob/main/CODE_OF_CONDUCT.md).

# Licensing

    Licensed under the Apache License, Version 2.0 (the "License");
    you may not use this file except in compliance with the License.
    You may obtain a copy of the License at

        http://www.apache.org/licenses/LICENSE-2.0

    Unless required by applicable law or agreed to in writing, software
    distributed under the License is distributed on an "AS IS" BASIS,
    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
    See the License for the specific language governing permissions and
    limitations under the License.

NOTE: This software may depend on other packages that may be licensed under different open source licenses.
