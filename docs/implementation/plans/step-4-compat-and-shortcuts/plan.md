# Step 4 · GNOME compatibility and shortcuts

Base `fix/window-tiling-bugs` at `d04103a`, four commits ahead of fetched `origin/main` (`3f68848`). Line numbers refer to this base.
Scope covers bugs 10–14, the requested documentation corrections and removal of the obsolete Forge files.
Risk is moderate for Shell input, focus, monitor placement and installer behaviour. The proposed upgrade leaves stored preferences untouched.
No data migration, runtime dependencies, changes to global shortcuts, edits to `apply-settings.sh`, extra numbered shortcuts, new workspace creation by the extension, tree redesign, install on the real desktop or Shell restart.

Implement in order after independent plan review and owner approval. For each step, run its new tests against the old implementation, record the failure, then fix and rerun. Paths below are relative to the repository.

## Decisions after plan review (these win over anything below)

- **Pins on a shared monitor.** There every window is on all workspaces, so a pin means nothing: tile normal windows and ignore the sticky bit. No `WeakSet`, no pin bookkeeping. A window still pinned when it returns to the primary monitor becomes untiled again.
- **Monitor entry.** The `window-entered-monitor` handler must not skip windows that just became ineligible: drop its eligibility check so the rebuild prunes them.
- **Not fixed here.** (a) Dynamic workspaces: removing an empty workspace shifts indexes and resets sizes. This exists today and is outside the approved scope; report it. (b) Toggling the sharing preference while only a pinned window is affected: corrects itself at the next window or workspace event.
- **Auto-repeat.** Keep the one-line rule for all one-shot actions. Holding Alt+M or a toggle has the same cause as holding close.

## 1. Bug 10 · Register distinct names and follow the moved window

**Cause.** `extension/src/keybindings.js:27,43–51,100–107` registers the names from
`extension/schemas/org.gnome.shell.extensions.glazewm.gschema.xml:79,130–165`.
[Shell forwards the name](https://github.com/GNOME/gnome-shell/blob/51.2/js/ui/windowManager.js#L1106-L1111) and
[Mutter rejects an existing name before reading its settings](https://github.com/GNOME/mutter/blob/51.2/src/core/prefs.c#L1955-L2003).
[Built-ins](https://github.com/GNOME/mutter/blob/51.2/src/core/keybindings.c#L2599-L2648) reserve all ten names even when their accelerator lists are empty.
The manager records failed registrations too, so disable can remove someone else's dynamic binding.

**Which binding wins?** Different names with identical accelerators can register. For the same primary keycode and modifiers, the last
[indexed binding replaces the previous entry](https://github.com/GNOME/mutter/blob/51.2/src/core/keybindings.c#L592-L624). Secondary keycodes yield to an existing entry.
[Indexing uses hash-table traversal](https://github.com/GNOME/mutter/blob/51.2/src/core/keybindings.c#L829-L842), whose
[order is unspecified](https://docs.gtk.org/glib/type_func.HashTable.foreach.html). Checked Mutter 45–51. Neither party has guaranteed priority. One handler runs.
An overwrite warning can remain. The duplicate-name warning must disappear for the ten keys.
Read-only checks confirm the owner's ten shortcuts, close and minimize match `apply-settings.sh:34–42`, with nine static workspaces and sharing off.

**Tests first**

1. In `tests/test-keybindings.js`, make the mock return nonzero action IDs on success and 0 on rejection. Assert all ten new names map to the original actions, invoke callbacks, and verify disable removes only successes. Simulate rejection of `toggle-recent-workspace`. Today names collide and failed registrations are removed.
2. In `tests/shell/harness.js:11` add EVDEV `f: 33` and `q: 16`. In `tests/shell/scenarios.js` add `shortcuts`. In this isolated session clear GNOME's fullscreen and move-to-2 accelerators, settle, open A and B, focus B. Press Alt+F twice and check fullscreen on then off. Press Alt+Shift+2 and assert workspace index 1, B there and focused, A and B each filling their monitor on their respective workspaces. Today the shortcuts do nothing. A rename alone leaves focus behind.
3. Move B back while floating and assert focus and floating state survive with no tree node. Repeat fullscreen and move with the owner's two matching GNOME bindings set in the isolated session. Assert outcomes regardless of winner. Check disabling GlazeWM leaves GNOME's bindings working. Never run the settings script.

**Changes**

- Prefix only the ten XML key names and matching `schemaKey` fields with `glazewm-`. Preserve defaults, action strings, handlers at `extension/extension.js:720,728`, and the recent-workspace name. Update move summaries to mention following. Record a key only if `wm.addKeybinding(...)` returns a nonzero action ID. Keep the private extension untouched.
- Replace `extension/extension.js:922–961`. Get the focused window and existing target by index. Return for missing window/target, current workspace, always-sticky window or shared secondary. Define `_isSharedMonitor(index)` here as `index >= 0 && Meta.prefs_get_workspaces_only_on_primary() && index !== global.display.get_primary_monitor()`. Call `Main.wm.actionMoveWindow(mw, targetWs)`.
  [Shell 45](https://github.com/GNOME/gnome-shell/blob/45.0/js/ui/windowManager.js#L1789-L1803) through
  [51](https://github.com/GNOME/gnome-shell/blob/51.2/js/ui/windowManager.js#L1891-L1905) mark the moving window for animation, change workspace, clear mouse mode and activate with focus. Mirror [Shell's guards](https://github.com/GNOME/gnome-shell/blob/51.2/js/ui/windowManager.js#L1797-L1805).
  The switcher popup belongs to the outer GNOME handler and may appear only when GNOME wins. Do not call private popup APIs.
- The installed `@girs/gnome-shell/dist/ui/windowManager.d.ts:67` declares the Shell UI `Workspace` widget where Shell passes `Meta.Workspace`. If `make check` reports that mismatch, use one documented `@ts-expect-error` on this call only. Keep the target a real `Meta.Workspace`.
- Delete manual removal, insertion, old focus selection and duplicate retiling. The existing workspace and focus handlers at `extension/extension.js:68–74,102–111,460–469` reconcile both trees and opacity. The old insertion could tile a floating window. Keep fullscreen toggle at 887–897. Check both paths using ordinary fullscreen-capable windows.

**Upgrade.** After updating both schema copies and reloading the extension, the ten new keys use their defaults. Old custom arrays, including disabled shortcuts, remain stored under the old names and no longer apply. They never registered in GlazeWM. Add a README note to record custom arrays before upgrading and reapply them under `glazewm-toggle-fullscreen` and `glazewm-move-to-workspace-1` through `-9` in the extension schema. No automatic copy, reset or GNOME settings change.

## 2. Bug 11 · Ignore repeated presses for one-shot actions

**Cause.** `extension/src/keybindings.js:100–107` passes zero flags to every binding. `extension/extension.js:906–911` looks up focus on every invocation, so the next repeat can delete the next window.
[Mutter consumes repeated events with IGNORE_AUTOREPEAT](https://github.com/GNOME/mutter/blob/51.2/src/core/keybindings.c#L1466-L1473). Its built-in close already uses this flag.

1. In `tests/test-keybindings.js` inject a nonzero sentinel for the flag. Assert exact flags for every registration using the independent expected list of repeatable actions. Currently all flags are zero.
2. In `tests/shell/harness.js:121–127` extract `hold(ms, ...keys)` from `press`, release in reverse order in `finally`, keep ordinary presses at 50 ms. Add `holdKeys` in `tests/shell/scenarios.js`. Clear GNOME's close shortcut in this session to avoid masking the failure. Open three windows. Hold Alt+P for 1.2 s and verify more than one 5-point step as a positive repeat control. Hold Alt+Shift+Q equally long. Today multiple windows close. Require exactly the focused one gone, then a fresh press closes one more.
3. Pass `ignoreAutorepeat: Meta.KeyBindingFlags.IGNORE_AUTOREPEAT` from `extension/extension.js:54–59` into the manager constructor at `extension/src/keybindings.js:74`. Keep the module GI-free. Use `/^(focus|swap|resize)-/.test(binding.action) ? 0 : this._ignoreAutorepeat`. This includes floating move/resize in repeatable actions. Close, float, split, tiling, fullscreen, minimize, switch, move-to-workspace and recent workspace fire once. A private owner of the recent binding controls its own flags.
4. Supply the flag in the existing VM's fake `Meta` in `tests/test-extension-entry.js:181–203`. Keep the existing Node shortcut action tests unchanged.

## 3. Bug 12 · Share secondary layouts and cover workspace 10+

**Cause.** GNOME's Shell schema override sets both `workspaces-only-on-primary` and `dynamic-workspaces` true. The bare Mutter schema defaults to false here. The harness forces both false at `tests/shell/harness.js:151–152`.
[Mutter merges monitor policy and pin requests](https://github.com/GNOME/mutter/blob/51.2/src/core/window.c#L5312-L5348).
For a sticky window [get_workspace returns the active workspace](https://github.com/GNOME/mutter/blob/51.2/src/core/window.c#L6950-L6964).
Thus `extension/src/tiler.js:226–244,295–306` rejects every shared window and may misclassify small above windows as PiP.
Relaxing that filter alone would relocate windows at `extension/extension.js:487–511` on each switch and reset shares.
Separately, `extension/extension.js:215–221,250–262` caps tree nodes at nine. Even a static tenth workspace fails.

**Tests first**

1. In `tests/test-tiler.js`, test identical normal sticky windows with and without monitor-imposed stickiness. Include a small above calculator, always-sticky, title/role PiP, transient and skip-taskbar. The shared normal window is rejected today. Keep the existing flag-only PiP test for independent monitors.
2. In `tests/test-extension-entry.js` stub the live Meta preference and display primary index, including primary index 1. Check late above notification on a shared normal window does not add a floating ID.
3. Add `sharedMonitor` in `tests/shell/scenarios.js`. Enable sharing only in this session via Gio settings and settle before opening clients. Move two normal windows to the secondary, assert both report sticky, tile, resize to an unequal split and swap. Capture actual rectangles, order, shares and parent identity. Switch 1→2→1 with Alt+digits and check all remain identical after each switch. Check that a pinned window on the primary and a real PiP occupy no tiles, and that the pinned window gets a tile on the secondary and loses it when it returns to the primary. Today the secondary never tiles. Keep the existing independent-monitor drag scenario.
4. Add `workspaceTen` in the same file. Starting with the harness's static workspaces, increase `org.gnome.desktop.wm.preferences num-workspaces` to 10 after enable, wait for count, activate index 9 via the manager, open two clients and assert a full 50/50 row. Today they have no monitor node. This deterministically tests live growth without dynamic removal of empty workspaces.

**Changes**

- In `extension/extension.js:215–260` replace 9 with `global.display.get_workspace_manager().get_n_workspaces()` on each ensure. Existing lookup ensures nodes on demand. Drop the duplicate ensure at 259. Keep shortcuts limited to 1–9 and leave vacant nodes alone.
- Reuse step 1's predicate in `_getMonitorNode` by calling `this._getWorkspaceNode(this._isSharedMonitor(monitorIndex) ? 0 : workspaceIndex)`. Both insertion and rendering use this lookup. Use the actual active work area for shared monitors. Skip their duplicate pass in `_tileWorkspace` (597–601) for an inactive destination. Never normalize primary workspace identity or change global `resolveWorkspaceIndex`.
- In `extension/src/tiler.js:210,233,272,296–305` add optional `monitorSticky = false` to both predicates. Pass it through the nested PiP call. Ignore the effective sticky bit only when monitor-imposed, including in the weak above/size heuristic. Keep strict title, suffix and role detection, always-sticky and all other exclusions. Do not broaden native Wayland pinning.
- In `extension/extension.js` compute that boolean in one window helper. It returns `_isSharedMonitor(resolveMonitorForWindow(mw, display))`. Never treat `is_always_on_all_workspaces()` as a user-pin detector.
  Pass the result at eligibility checks (93, 436, 483, 516, 539, 832) and direct PiP checks (451, 692), using a small instance wrapper for the repeated eligibility call. Retain live re-evaluation on map, monitor changes, workspace changes and rebuild. Test both directions and tracking after reload.

**API limit.** The [explicit request bit is private](https://github.com/GNOME/mutter/blob/51.2/src/core/window-private.h#L427-L430).
[Always-sticky only reports window policy](https://github.com/GNOME/mutter/blob/51.2/src/core/window.c#L7995-L7999).
[Shell hides the pin menu on shared monitors](https://github.com/GNOME/gnome-shell/blob/51.2/js/ui/windowMenu.js#L99-L113).
Pinned and ordinary windows look identical there, hence the decision above.

## 4. Bug 13 · Unmaximize across Mutter versions

**Cause.** `extension/extension.js:623–641` calls with no argument inside a catch, which can skip placement on old Shell. Lines 849–851 skip unmaximizing entirely when `is_maximized` is absent.
Checked public headers 45–51. [48 still requires directions](https://github.com/GNOME/mutter/blob/48.0/src/meta/window.h#L292-L294).
[49 adds is_maximized and drops the argument](https://github.com/GNOME/mutter/blob/49.0/src/meta/window.h#L266-L292).

1. In `tests/test-extension-entry.js` reuse the VM with `Meta.MaximizeFlags.BOTH` stubbed. Drive both real call sites. For tiling, supply one shown node, actor, nonzero rect and a layout result instead of the empty fake. For floating, set focused window and stub the tree lookup. Record arguments and frame placement outside swallowed catches. Old fake lacks `is_maximized` and requires `[BOTH]`, modern fake expects `[]`. Today legacy calls are missing or have zero arguments.
2. In `extension/extension.js` use one local function with the following body. Invoke it for either maximized axis in initial tiling, retaining the existing fully maximized, previously tiled early return and position retry. For floating use both axis properties together to preserve the current full-maximize condition. Cover partial edge tiling, neither axis and later user maximize.

   ```js
   if (typeof mw.is_maximized === "function") mw.unmaximize();
   else mw.unmaximize(Meta.MaximizeFlags.BOTH);
   ```

3. Extend `maximize` in `tests/shell/scenarios.js` to float a focused maximized client and verify it unmaximizes and centers. Run existing maximize and drag cases too. `make check` only checks GNOME 51 declarations and cannot validate the old signature or an untyped parameter. Legacy argument dispatch has header and mock coverage only. GJS marshalling, Shell 45–48 animation, focus and resulting geometry require real old sessions.

## 5. Bug 14 · Register on an empty enabled list

**Cause.** `scripts/install-local.sh:21–25` turns `@as []` into `@as [, 'glazewm@erickwinz.github.io']` and masks the failed write. The host may already have a distribution-provided entry.

1. Add `tests/test-install-local.js` to the existing Node glob. Spawn `/bin/bash scripts/install-local.sh` from repo root with a fresh temporary HOME and XDG config/data/cache/state/runtime dirs, no inherited session bus, and a private PATH. Link only needed file tools, sed and schema compiler. Stub both `gsettings` and `gnome-extensions` there before running. Never fall back to desktop tools. Clean the temporary directory in `finally`.
2. Have the stub supply `@as []`, `[]`, a populated array and an already registered UUID. Record writes, reject malformed arrays, assert exact preservation/order, no duplicate write on rerun, and simulate failed enabled-list write. Today the empty string arrays yield a leading comma and failure still prints success.
3. In `scripts/install-local.sh:22–26` check for the quoted UUID as a complete entry. For either empty representation set `UPDATED_EXTS="['$UUID']"`. Otherwise strip only the final bracket via Bash parameter expansion and append `, '$UUID']`. Remove `|| true` on the enabled-list write so `set -e` propagates errors. Leave optional live enable and unrelated master-switch policy alone.

## 6. Documentation and Forge cleanup

- Correct `README.md:3,72,109`, `extension/src/opacity.js:3` and the same header at `extension/extension.js:4` to 235/255 (about 92%). The schema at 9–12 and opacity defaults agree. The README also incorrectly says child actors get dimmed. Lines 36–44 of the controller keep them at 255. Update README lines 80 and 94–97 for move-and-follow and ±5% of the visible split or floating work area per press, subject to limits (`extension/extension.js:713–716`).
- In `README.md:13–26,60–65` separate install from development. Node and npm are unnecessary at runtime. `make test` needs Node with `--test`, make and GLib schema compilation. `make check` needs npm including npx and downloads locked TypeScript 7.1.2 and GNOME types 51.0.1 when needed (`Makefile:19–32`). Include `npm` alongside `nodejs` for development in both distro examples. Mention `gnome-shell-test-tool`, `dbus-run-session`, GTK 4, PyGObject and zip for Shell tests.
  Verified Node 18.20.8 with npm 10.9.9, 66/66 tests and `make check` using existing dependencies. Recommend a maintained Node release, list 18.20.8 as tested, avoid claiming every 18.x/npm pair works. Fresh npm installation was outside this planning pass.
- `git grep -n patches/ d04103a -- ':!patches'` finds only `README.md:115`. The settings script addresses installed Forge schemas and reads no patch files. Delete only `patches/extension.js`, `patches/tree.js` and `patches/window.js` (4,709 lines total). Remove the sentence describing that directory, retaining GlazeWM credit and non-affiliation.
- **Provenance.** Compared JS token runs after removing comments and inspected resize and opacity manually. No substantial verbatim Forge block found in current `extension/`. Longest overlap was the standard `move_resize_frame` call. However, `git show 9424445:extension/src/tree.js` has a distinctive matching clamp and delta block from `patches/window.js:880–916`, labelled GlazeWM there. Commit `a989a05` rewrote that arithmetic. Preserve historical credit with a short replacement such as “Earlier versions used patches to the Forge GNOME extension (GPL-3.0-or-later).” This avoids claiming independent provenance based on current text alone.

## Verification

Run focused commands before and after each fix. Recompile schemas after the rename. Run Shell scenarios serially when memory is tight. Only the isolated harness may change desktop settings.

```sh
make schemas
node --test tests/test-keybindings.js tests/test-extension-entry.js tests/test-tiler.js
node --test tests/test-install-local.js
bash -n scripts/install-local.sh
for scenario in shortcuts holdKeys sharedMonitor workspaceTen maximize dragToMaximize mouseDrag pip pipXwayland reload; do
    tests/shell/run.sh "$scenario" || exit 1
done
make test
make check
make test-shell
npx -y node@18 --test tests/*.js
npx -y node@18 node_modules/typescript/bin/tsc
git diff --check
test ! -d patches
! git grep -n 'patches/' -- README.md extension scripts tests Makefile
! rg '80%|\b204\b|[+-]2%' README.md extension/src/opacity.js extension/extension.js
```

Inspect failures and record exact gate output. Require independent diff review, including the shortcut conflict case, shared monitor identity and installer isolation. No commit, push or install authorized.
