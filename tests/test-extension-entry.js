import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";

test("extension.js exports default Extension subclass", () => {
  const content = fs.readFileSync("extension/extension.js", "utf8");
  assert.ok(content.includes("export default class GlazeWMExtension"));
  assert.ok(content.includes("enable()"));
  assert.ok(content.includes("disable()"));
  assert.ok(content.includes("monitors-changed"));
  assert.ok(content.includes("notify::focus-window"));
  assert.ok(content.includes("this._signals = []"));
  assert.ok(content.includes("this._trackedWindows = new Map()"));
  assert.ok(content.includes("_trackWindow(metaWindow)"));
  assert.ok(content.includes("move_frame(true, rect.x, rect.y)"));
  assert.ok(content.includes("resetWindowOpacity"));
  assert.ok(/import\s*\{[^}]*resetWindowOpacity[^}]*\}\s*from\s*"\.\/src\/opacity\.js"/.test(content));
});
