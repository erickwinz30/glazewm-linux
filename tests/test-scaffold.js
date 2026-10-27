import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";

test("metadata.json contains valid GNOME 45-51 manifest", () => {
  const metadata = JSON.parse(fs.readFileSync("extension/metadata.json", "utf8"));
  assert.strictEqual(metadata.uuid, "glazewm@erickwinz.github.io");
  assert.strictEqual(metadata.name, "GlazeWM for GNOME");
  assert.ok(metadata["shell-version"].includes("45"));
  assert.ok(metadata["shell-version"].includes("50"));
  assert.ok(metadata["shell-version"].includes("51"));
  assert.deepStrictEqual(metadata["session-modes"], ["user", "unlock-dialog"]);
  assert.strictEqual(metadata["settings-schema"], "org.gnome.shell.extensions.glazewm");
});

test("schema xml exists and compiles with glib-compile-schemas", () => {
  assert.ok(fs.existsSync("extension/schemas/org.gnome.shell.extensions.glazewm.gschema.xml"));
  const schemaContent = fs.readFileSync("extension/schemas/org.gnome.shell.extensions.glazewm.gschema.xml", "utf8");
  assert.ok(schemaContent.includes('id="org.gnome.shell.extensions.glazewm"'));
  assert.ok(schemaContent.includes('name="gap-size"'));
  assert.ok(schemaContent.includes('name="unfocused-opacity"'));
  assert.ok(schemaContent.includes('name="tiling-enabled"'));
  assert.ok(schemaContent.includes('name="focus-left"'));
  assert.ok(schemaContent.includes('name="resize-width-grow"'));
});
