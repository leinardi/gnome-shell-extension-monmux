# AGENTS.md

## HARD RULE: no monitor writes by any AI agent

**No AI agent — main session, subagent, reviewer, or any tool-driven automation — may run a command
that switches a monitor's input.** Only the human user does that, by hand, when they decide to. This
applies during implementation *and* during review.

In this repository the write is a click: opening the panel menu of a build that can reach the real
`monmux` and picking an input is exactly the same act as running `monmux switch`, and it is
forbidden for the same reason.

Forbidden for agents:

- clicking an input in a Shell — nested or live — whose `monmux` is the real binary
- `monmux switch` without `--dry-run`, including `monmux switch --unsafe-model …`
- `ddcutil setvcp …`, any `ddcutil` invocation with `--i2c-source-addr`, `m1ddc … set …`, `i2cset`,
  `i2ctransfer`, or any direct write to `/dev/i2c-*`
- `gnome-extensions enable monmux@leinardi.github.io` in the user's live session followed by
  interacting with the menu
- `make ext-nested` with `tests/bin` removed from `PATH`, or any other nested session that can
  resolve the real binary

Allowed for agents (read-only):

- `make ext-nested` — it prepends `tests/bin` to `PATH`, so the Shell inside it can only ever find
  the fake `monmux`
- `monmux info`, `monmux doctor`, `monmux switch … --dry-run`, `monmux catalog list`,
  `monmux catalog show …`
- `monmux version`, `ddcutil --version`, `ddcutil detect`, reading `/sys/class/drm/**`

**Tests never execute the real `monmux`.** `tests/main.js` prepends nothing itself: the `test` npm
script puts `tests/bin` first on `PATH`, and then `main.js` resolves
`GLib.find_program_in_path('monmux')` and refuses to run a single test unless it is the fake at
`tests/bin/monmux`. A suite that finds the real binary exits 1 before the first assertion. Do not
relax that check, and do not add a test that spawns anything.

Hardware validation is a checklist the human runs — [`docs/testing.md`](docs/testing.md). Agents
prepare the commands and wait.

CI runs no `monmux` command at all, and installs neither `monmux` nor `ddcutil`.

`.claude/settings.json` denies the forbidden commands it can name: `monmux switch`,
`ddcutil setvcp` (both also with options before the subcommand), `ddcutil --i2c-source-addr…`,
`i2cset` and `i2ctransfer`, each with or without `sudo`; `m1ddc`; `gnome-extensions enable`; and the
two obvious ways to write a `/dev/i2c-*` node: an `Edit` rule on `/dev/i2c-*`, which also covers a
shell redirect or `tee` into one, and `dd of=/dev/i2c-*`. Two things about that list. It denies
**every** `monmux switch`, `--dry-run` included, because a permission pattern matches a prefix and
cannot tell one from the other, and erring closed is the whole point of this repository — run a dry
run yourself with `!` when you need one. And it is defence in depth, not the boundary: a deny list
cannot enumerate every spelling of a write, so the rule above is the authority and a command that is
merely *unlisted* is not thereby allowed.

## What this is

A GNOME Shell extension that puts the attached monitors in the top panel and switches them between
video inputs when you pick one. It decides nothing: [`monmux`](https://github.com/leinardi/monmux)
is a separate command-line tool that identifies each monitor against a built-in catalog and refuses
anything it cannot positively identify or that the catalog does not explicitly enable. This
extension runs it, renders what it reports, and reports back what it said. When `monmux` is not
installed, the menu says so and links to it.

Shell versions 46 through 50. GPL-2.0-or-later, the norm on extensions.gnome.org. Publication there
comes later; today this is installed from source.

| Page | What it answers |
| --- | --- |
| [`README.md`](README.md) | What this is, how to install it, what it does. |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Prerequisites, the workflow, the rule above in prose. |
| [`docs/architecture.md`](docs/architecture.md) | The model, the client, and the extension's lifecycle. |
| [`docs/testing.md`](docs/testing.md) | How the no-write rule is enforced, and the human checklist. |
| [`docs/release.md`](docs/release.md) | How a release is cut and recovered, and the manual extensions.gnome.org upload. |
| [`SECURITY.md`](SECURITY.md) | What the threat model is and how to report a vulnerability. |
| [`.agents/skills/gjs-style-guide/SKILL.md`](.agents/skills/gjs-style-guide/SKILL.md) | The GJS rules this repository enforces. |
| [`.agents/skills/adversarial-review/SKILL.md`](.agents/skills/adversarial-review/SKILL.md) | How a change here is reviewed. |

## Layout

- `src/` — exactly what `gnome-extensions pack` bundles, and nothing else.
  - `src/extension.js` — the Shell side. Thin: lifecycle, and calls into `src/ui` and `src/lib`. No
    parsing, no policy.
  - `src/prefs.js` — the preferences window. A separate GJS process with GTK and no Shell: never
    import St, Clutter or anything under `resource:///org/gnome/shell/ui/`. It runs `monmux` only
    through `readOnly(spawn)`, which refuses a `switch` and `--show-serial` before any process
    starts, and ties every run to one cancellable closed with the window.
  - `src/lib/` — no `gi://St`, no `gi://Clutter`, no `resource:///`, no Shell import of any kind.
    This is what the test suite can run under plain `gjs`, and the reason to put logic here rather
    than in a widget. One role per module:
    - `monmux.js` — everything that talks to `monmux`, in two halves: the pure client, which builds
      argv arrays and classifies answers, and `spawn`, the one adapter in the repository that starts
      a process. Nothing else spawns.
    - `exitCode.js` — the only place an exit code is given a meaning.
    - `version.js` — the version gate.
    - `model.js` — what the menu shows, built from what `monmux` reported. Pure, and it emits codes,
      never sentences.
    - `reasons.js` — the only mapping from a code to text a user reads, translated through the
      `gettext` it is handed.
    - `links.js` — the only source of URLs. Nothing else builds one.
    - `serials.js` — the serials a click is pinned with, read from `info --show-serial` only while
      the user opted in, and kept out of the model. Nothing it reads is rendered or logged, a
      failure included.
    - `shortcuts.js` — the keyboard shortcut slots: each slot's two settings keys, and whether the
      input a slot names can be handed to `monmux`. The argv is still built in `monmux.js`.
  - `src/ui/` — the widgets, built from the model and from nothing else. Shell imports belong here
    and in `extension.js` only. No sentence and no URL of its own: every word comes from
    `reasons.js`, every link from `links.js`. Nothing here spawns, and nothing here is unit tested —
    widgets need a Shell, so they are checked in `make ext-nested`.
    - `indicator.js` — the panel button and its menu. The indicator owns its `PanelMenu.Button`
      rather than subclassing it, so the extension adds `indicator.button` to the panel and destroys
      it through `indicator.destroy()`.
    - `notify.js` — the one notification source, and what each switch result says.
    - `common.js` — opening a link, and cutting raw output to a length a menu line can hold.
  - `src/schemas/` — the GSettings schema. `make ext-schemas` compiles it; the compiled file is not
    committed.
- `tests/` — the gjs suite, the harness, the fixtures, and `tests/bin/monmux`, the fake that is the
  only `monmux` any automated thing in this repository is allowed to see.
- `scripts/check-metadata.js` — the pre-commit gate on `src/metadata.json`.
- `scripts/check-bundle.js` — what `make ext-pack` checks the zip against: `src/`, plus a compiled
  catalog per language.
- `scripts/check-pot.js` — the translation template's drift check, and with `--write` its
  regeneration. The xgettext arguments live here and nowhere else.
- `.mk/extension.mk` — every `ext-*` target. `Makefile` itself holds no recipes.
- `po/` — the translation template, `po/LINGUAS` and one `.po` per language. After changing a
  user-visible string, run `make ext-pot` and commit what it changed: `make ext-pot-check`, which CI
  and `make verify` run, fails otherwise. Both need `gettext` installed, and so does `make ext-pack`
  once `po/` exists.

## Common commands

```bash
make ext-deps          # npm ci — required once after cloning, the hooks depend on it
make verify            # ext-lint + ext-typecheck + ext-test + ext-pot-check + ext-schemas + ext-pack
make ext-lint          # eslint . --max-warnings 0
make ext-lint-fix      # the same with --fix
make ext-typecheck     # tsc --noEmit over @girs types
make ext-test          # the gjs suite, against tests/bin/monmux
make ext-pot           # regenerate po/*.pot and merge it into every po/*.po (needs gettext)
make ext-pot-check     # fail when po/ lags behind src/ (needs gettext)
make ext-schemas       # glib-compile-schemas --strict src/schemas
make ext-pack          # dist/monmux@leinardi.github.io.shell-extension.zip
make ext-install       # install that zip into this user's session
make ext-nested        # a nested Shell that can only see the fake monmux — agent-safe
make ext-logs          # journalctl -f -o cat /usr/bin/gnome-shell
make check             # pre-commit on all files: the authoritative local gate, as CI's pre-commit-all
make check-stage       # pre-commit on the staging area only
make pre-commit-install  # install the pre-commit and commit-msg hooks
make mk-common-update  # refresh the shared make-common snippets
```

The Makefile pulls shared snippets from `leinardi/make-common@v1` into `.mk/` on first run. To
refresh: `make mk-common-update`.

## Invariants

Do not weaken any of these.

1. **The extension re-implements no policy.** Which monitor may be written to, which input is
   enabled for it, and what bytes that means are `monmux`'s decisions, taken against evidence in its
   catalog. This extension renders them. It never infers that an input is probably fine, never
   retries a refusal, never offers a raw VCP anything, and never asks a monitor what input it is
   currently on — `monmux` does not read that, so neither does the menu.
2. **One subprocess, one way.** Only `src/lib/monmux.js` spawns anything, and it spawns `monmux`
   resolved from `PATH` through `Gio.Subprocess` with an **argv array**: never a shell string, never
   a synchronous call on the Shell's main loop, never a path the user can configure. A configurable
   binary path is a way to run an arbitrary program as the user, from a menu.
3. **Exit codes are mapped exactly.** `0` sent, `2` refused with nothing written, `64` a request
   `monmux` rejected before opening anything, also with nothing written, `1` the tool ran and
   failed and the write status is unknown, anything else unexpected. `src/lib/exitCode.js` is the
   one place that knows this. Only a refusal or a rejected request may be reported to the user as
   "nothing was written"; a failure says the status is unknown, in those words. Every document must
   carry `"schemaVersion": 1`; one that does not is not read at all.
4. **Everything created in `enable()` dies in `disable()`.** Widgets destroyed, signal handler ids
   disconnected, `GLib` timeout and idle sources removed, notification sources destroyed, in-flight
   subprocesses cancelled through a `Gio.Cancellable` whose callback survives the disable. Nothing
   is built in a constructor: the Shell keeps the extension object across enable/disable cycles, so
   a constructor's work outlives the `disable()` that was supposed to undo it.
5. **No serial is shown unless the user opted in.** `monmux` redacts by default, and this extension
   displays what it prints. A feature that passes `--show-serial` has to be a deliberate,
   user-driven action, and its output never goes into a log line.
6. **Layer separation holds.** No GTK in `extension.js`. No St or Clutter in `prefs.js`. Nothing
   under `src/lib/` imports the Shell, so the suite can run it under plain `gjs`.
7. **Every user-visible string goes through gettext**, never a bare literal. Extension-side text
   comes only from `src/lib/reasons.js`, written as `_()` calls and translated through the
   extension's `this.gettext` that `extension.js` hands it; `prefs.js` imports `gettext as _`.
8. **The e.g.o review rules are a floor**: no side effects at import time, no `Lang`, no `Mainloop`,
   no `ByteArray`, no minified or generated code in the zip, no telemetry, no network access.

## Style

GJS style is enforced by `eslint.config.js`, which is GNOME Shell's own rule set
(`eslint-config-gnome`) plus this repository's overrides. The rules are written out in
[`.agents/skills/gjs-style-guide/SKILL.md`](.agents/skills/gjs-style-guide/SKILL.md); read it before
writing JavaScript. `tsc --checkJs` runs over the same files against `@girs/gnome-shell`.

**The types are pinned to Shell 50, not to 46.** Pinning them to the oldest supported Shell was the
intent — an API that only exists in a newer Shell would then be a type error here rather than a
crash on somebody's 46 desktop — and it does not work: `@girs/gnome-shell@46.0.2` is a July 2024
release whose dependencies are the `…-4.0.0-beta.12` generation of the `@girs` packages, while the
current `@girs/gjs` is the unified `4.x` line. Installed together they produce type errors that
describe the disagreement between two generations of type packages, not anything about Shell 46. So
`make ext-typecheck` does **not** tell you whether an API exists in 46. Compatibility across 46–50
is a review question and a runtime one: check the API's "since" version in the GNOME documentation
before using it, and the human checklist in [`docs/testing.md`](docs/testing.md) is where it is
actually observed. Revisit this pin if `@girs` ever republishes the older Shell types against the
current core packages.

## Licence headers

Every source file starts with the GPL-2.0-or-later notice from
`.idea/copyright/GPL_2_0_or_later.xml` (IntelliJ applies it as the "GPL 2.0 or later" profile), with
the year of the file's first commit: JavaScript and TypeScript in a `/* */` block, shell scripts and
make files in `#` comments after any shebang. extensions.gnome.org expects GPL-2.0-or-later, so the
check also rejects a GPL-2.0-only or GPL-3.0 grant. `leinardi/make-common`'s `check-license-headers`
pre-commit hook enforces it on every commit and in CI's `pre-commit-all`, as `.license-headers.conf`
tells it to; `pre-commit run check-license-headers --all-files` runs it alone.

- **Governed:** `.js`, `.mjs`, `.cjs`, `.ts` and `.sh` files, extensionless scripts with a `#!` line
  (`tests/bin/monmux`), the `Makefile` and the repo-local `.mk` files.
- **Exempt:** the make-common files (the snippets in the Makefile's `MK_COMMON_FILES` and
  `scripts/bootstrap-mk-common.sh`, which carry make-common's MIT header). `po/`, YAML, JSON and
  Markdown are not governed.

## Generated or vendored: never hand-edit

- `.mk/help.mk`, `.mk/pre-commit.mk`, `.mk/.mk-common-version` and `scripts/bootstrap-mk-common.sh`:
  fetched from `leinardi/make-common@v1`; refresh them with `make mk-common-update`, and port a
  change upstream.
- `po/gnome-shell-extension-monmux.pot`: regenerated by `make ext-pot` from `src/`; the msgids and
  references in each `po/*.po` are merged by the same target. A translator edits only the `msgstr`
  lines of a `.po`.
- `package-lock.json`: written by npm (`npm install`, or a Dependabot update), never by hand.
- `dist/` and `src/schemas/gschemas.compiled`: build outputs, not committed.

## Validation matrix

Run before considering an edit done. `make check` applies to every row.

| You edited | Run |
| --- | --- |
| `src/lib/**` or `tests/**` | `make ext-lint ext-typecheck ext-test` |
| `src/extension.js`, `src/prefs.js` | `make verify`, then `make ext-nested` and open the menu |
| `src/metadata.json`, `src/schemas/**` | `make ext-schemas`, then `make check-stage` (the `ext-metadata` hook) |
| `package.json`, `eslint.config.js`, `tsconfig.json`, `ambient.d.ts` | `make ext-deps`, then `make verify` |
| `scripts/check-*.js` | `make ext-lint`, then the target that runs it: `make check-stage` (`ext-metadata`) for `check-metadata.js`, `make ext-pack` for `check-bundle.js`, `make ext-pot-check` for `check-pot.js` |
| `.license-headers.conf` | `pre-commit run check-license-headers --all-files --verbose`; strip one governed file's header and see the hook name it |
| `Makefile`, `.mk/**` | `make check`, `make help`, and the changed targets |
| `.pre-commit-config.yaml`, `.github/workflows/**` | `make check` (it runs actionlint), and `pre-commit run --all-files` with the `SKIP` list of CI's `pre-commit-all` job still passing |
| anything user-visible | `make verify`, then `make ext-pot` and commit `po/` if a string is new or changed |
| docs or a skill | `make check`, and read the rendered result |

## Pull request reviews

[ai-code-review](https://github.com/leinardi/ai-code-review) reviews every pull request with Claude
(`.github/workflows/ai-review.yaml`, settings in `.ai-code-review.yaml`; the versions on `main`
count). The App `leinardi-ai-review-public` posts the results. It replaces CodeRabbit: do not comment
`@coderabbitai` any more. The workflow runs on `pull_request_target` and uses ai-code-review at
`@v1`, not at a commit SHA: it is the maintainer's own, and its releases are to reach every
repository.

- **It starts by itself** when a pull request is opened, marked ready or pushed to. Comment `/review`,
  with nothing else in the comment, to get a review again or after a failed one. Every review uses the
  maintainer's Claude plan, so push finished work, not every small step.
- **One comment is the summary**, edited after each round: the result, the open findings and a prompt
  with all of them. New findings on the diff also get inline comments. Older reviews are hidden.
- **Check each finding against the code.** Fix it, or answer in its conversation why it does not hold:
  the next round reads the answer. Conversations about fixed findings are resolved automatically.
- **The required check `ai-code-review (main)`** is green when nothing blocks the merge, yellow while
  there is no result, and red for blocking findings or a failed review; its text gives the reason.
- **Approvals:** the App approves the maintainer's pull requests when nothing blocks them. It never
  approves those of bots, such as Dependabot, or from forks: they get the comment, the check and,
  where something blocks, a request for changes, and the maintainer decides. A fork's pull request
  needs a `/review` from the maintainer for each commit.
- A push makes the approval outdated, and a pull request has to be up to date with `main`: update it
  once, right before the merge.

## Commit messages

All commits MUST be Conventional Commits 1.0.0 **with a scope**:
`<type>(<scope>)[!]: <description>`, optional blank-line body and footers. Enforced by the
`conventional-pre-commit` `commit-msg` hook (`--force-scope`) and by the `conventional-commits` CI
job. Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`, `style`,
`revert`. Breaking changes use `!` before `:` or a `BREAKING CHANGE:` footer. Release notes are not
built from these messages: the release lists the merged pull requests by title. Examples:
`fix(menu): refresh the items after a switch`, `ci(release): pin simple-tag-and-release`.

Release versions are derived by `svu` from the commits since the last tag, so a wrong type ships a
wrong version:

| Release | Commit | Example |
| --- | --- | --- |
| major | any type with `!` before the colon, or a `BREAKING CHANGE:` footer | `feat(prefs)!: drop the legacy settings keys` |
| minor | `feat` | `feat(menu): show the monitor model` |
| patch | `fix` | `fix(menu): refresh the items after a switch` |
| none | everything else: `perf`, `refactor`, `build`, `ci`, `chore`, `docs`, `style`, `test`, `revert` | `docs(readme): fix a link` |

The highest bump among the commits wins; with only "none" commits since the last tag, a release with
no version fails with "nothing to bump".

**Pick the type by whether the change should ship, not by what kind of change it is.** What ships is
the extension zip, `monmux@leinardi.github.io.shell-extension.zip`: what `make ext-pack` packs from
`src/`, with the compiled `po/` translations. Anything that changes the zip and that users should
receive is `fix` (or `feat`), even when it is a performance improvement, a refactor or a revert; a
change to CI, tooling, `scripts/`, tests or docs leaves the zip alone and is not. Use `perf`,
`refactor`, `style` and `revert` only when the commit is deliberately not meant to trigger a release
on its own. A `revert` of a shipped `feat` or `fix` is itself a `fix`. `svu` matches `feat`/`fix`
anywhere in the subject (e.g. `prefix:` counts as `fix:`), so avoid a word ending in `feat` or `fix`
directly before a colon in other subjects. PRs land as merge commits, so every commit counts, not
just the PR title. See [`CONTRIBUTING.md`](CONTRIBUTING.md#branches-commits-and-pull-requests) and
[`docs/release.md`](docs/release.md).
