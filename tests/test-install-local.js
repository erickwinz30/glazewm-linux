import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UUID = "glazewm@erickwinz.github.io";
const SUCCESS = "GlazeWM extension installed successfully.";
const REAL_TOOLS = ["mkdir", "cp", "sed", "glib-compile-schemas"];

const GSETTINGS_STUB = String.raw`#!/bin/bash
state="$GLAZEWM_INSTALL_TEST_STATE"
cmd="$1"
schema="$2"
key="$3"
if [[ "$cmd" == "get" ]]; then
  if [[ "$schema" == "org.gnome.shell" && "$key" == "enabled-extensions" ]]; then
    if [[ -f "$state/enabled" ]]; then
      printf '%s\n' "$(<"$state/enabled")"
    else
      printf '%s\n' "@as []"
    fi
  else
    printf '%s\n' "[]"
  fi
  exit 0
fi
if [[ "$cmd" == "set" ]]; then
  value="$4"
  printf '%s %s=%s\n' "$schema" "$key" "$value" >> "$state/set-calls"
  if [[ "$schema" == "org.gnome.shell" && "$key" == "enabled-extensions" ]]; then
    printf '%s\n' "$value" >> "$state/enabled-writes"
    if [[ -f "$state/fail-enabled-set" ]]; then
      printf '%s\n' "simulated enabled-extensions write failure" >&2
      exit 1
    fi
    q="'"
    re_empty='^(@as )?\[\]$'
    re_filled="^(@as )?\\[$q[^$q]*$q(, $q[^$q]*$q)*\\]$"
    if [[ ! "$value" =~ $re_empty && ! "$value" =~ $re_filled ]]; then
      printf 'malformed array: %s\n' "$value" >&2
      exit 1
    fi
    printf '%s\n' "$value" > "$state/enabled"
  fi
  exit 0
fi
exit 0
`;

const GNOME_EXTENSIONS_STUB = String.raw`#!/bin/bash
printf '%s\n' "$*" >> "$GLAZEWM_INSTALL_TEST_STATE/gnome-extensions-calls"
exit 0
`;

function findTool(name) {
  for (const dir of ["/usr/bin", "/bin"]) {
    const candidate = path.join(dir, name);
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Required test tool not found: ${name}`);
}

function writeExecutable(file, content) {
  fs.writeFileSync(file, content);
  fs.chmodSync(file, 0o755);
}

function readLines(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter((line) => line !== "");
}

function withSandbox(initialEnabled, fn, { failEnabledSet = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "glazewm-install-test-"));
  try {
    // It would split PATH and could let the real gsettings in
    assert.ok(!root.includes(path.delimiter), `temporary folder contains "${path.delimiter}": ${root}`);
    const home = path.join(root, "home");
    const bin = path.join(root, "bin");
    const state = path.join(root, "state");
    for (const dir of [
      home,
      bin,
      state,
      path.join(root, "config"),
      path.join(root, "data"),
      path.join(root, "cache"),
      path.join(root, "xdg-state"),
      path.join(root, "runtime"),
    ]) {
      fs.mkdirSync(dir, { recursive: true });
    }
    for (const name of REAL_TOOLS) {
      fs.symlinkSync(findTool(name), path.join(bin, name));
    }
    writeExecutable(path.join(bin, "gsettings"), GSETTINGS_STUB);
    writeExecutable(path.join(bin, "gnome-extensions"), GNOME_EXTENSIONS_STUB);
    fs.writeFileSync(path.join(state, "enabled"), initialEnabled);
    if (failEnabledSet) {
      fs.writeFileSync(path.join(state, "fail-enabled-set"), "");
    }

    const env = {
      HOME: home,
      XDG_CONFIG_HOME: path.join(root, "config"),
      XDG_DATA_HOME: path.join(root, "data"),
      XDG_CACHE_HOME: path.join(root, "cache"),
      XDG_STATE_HOME: path.join(root, "xdg-state"),
      XDG_RUNTIME_DIR: path.join(root, "runtime"),
      PATH: bin,
      GLAZEWM_INSTALL_TEST_STATE: state,
    };

    const run = () => {
      const result = spawnSync("/bin/bash", ["scripts/install-local.sh"], {
        cwd: REPO_ROOT,
        env,
        encoding: "utf8",
      });
      return {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
        enabled: fs.readFileSync(path.join(state, "enabled"), "utf8").trim(),
        enabledWrites: readLines(path.join(state, "enabled-writes")),
        setCalls: readLines(path.join(state, "set-calls")),
        gnomeExtensionsCalls: readLines(path.join(state, "gnome-extensions-calls")),
      };
    };

    return fn(run);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("installer registers the UUID when the enabled list is @as []", () => {
  withSandbox("@as []", (run) => {
    const result = run();
    assert.strictEqual(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(SUCCESS.replaceAll(".", "\\.")));
    assert.strictEqual(result.enabled, `['${UUID}']`);
    assert.deepStrictEqual(result.enabledWrites, [`['${UUID}']`]);
    assert.deepStrictEqual(result.gnomeExtensionsCalls, [`enable ${UUID}`]);
  });
});

test("installer registers the UUID when the enabled list is []", () => {
  withSandbox("[]", (run) => {
    const result = run();
    assert.strictEqual(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(SUCCESS.replaceAll(".", "\\.")));
    assert.strictEqual(result.enabled, `['${UUID}']`);
    assert.deepStrictEqual(result.enabledWrites, [`['${UUID}']`]);
  });
});

test("installer appends the UUID to a populated list in order", () => {
  const initial = "['background-logo@fedorahosted.org']";
  const expected = `['background-logo@fedorahosted.org', '${UUID}']`;
  withSandbox(initial, (run) => {
    const result = run();
    assert.strictEqual(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(SUCCESS.replaceAll(".", "\\.")));
    assert.strictEqual(result.enabled, expected);
    assert.deepStrictEqual(result.enabledWrites, [expected]);
  });
});

test("installer keeps the list when the UUID is already present", () => {
  const initial = `['background-logo@fedorahosted.org', '${UUID}', 'other@example.com']`;
  withSandbox(initial, (run) => {
    const result = run();
    assert.strictEqual(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(SUCCESS.replaceAll(".", "\\.")));
    assert.strictEqual(result.enabled, initial);
    assert.deepStrictEqual(result.enabledWrites, []);
  });
});

test("installer only matches the UUID as a complete quoted entry", () => {
  const initial = "['glazewm@erickwinz.github.io.old']";
  const expected = `['glazewm@erickwinz.github.io.old', '${UUID}']`;
  withSandbox(initial, (run) => {
    const result = run();
    assert.strictEqual(result.status, 0, result.stderr);
    assert.strictEqual(result.enabled, expected);
    assert.deepStrictEqual(result.enabledWrites, [expected]);
  });
});

test("installer does not write the UUID twice on rerun", () => {
  const initial = "['background-logo@fedorahosted.org']";
  const expected = `['background-logo@fedorahosted.org', '${UUID}']`;
  withSandbox(initial, (run) => {
    const first = run();
    assert.strictEqual(first.status, 0, first.stderr);
    assert.strictEqual(first.enabled, expected);
    const second = run();
    assert.strictEqual(second.status, 0, second.stderr);
    assert.strictEqual(second.enabled, expected);
    assert.deepStrictEqual(second.enabledWrites, [expected]);
  });
});

test("installer fails without success message when the enabled list write fails", () => {
  const initial = "['background-logo@fedorahosted.org']";
  withSandbox(
    initial,
    (run) => {
      const result = run();
      assert.notStrictEqual(result.status, 0);
      assert.doesNotMatch(result.stdout, new RegExp(SUCCESS.replaceAll(".", "\\.")));
      assert.strictEqual(result.enabled, initial);
      assert.strictEqual(result.enabledWrites.length, 1);
    },
    { failEnabledSet: true },
  );
});
