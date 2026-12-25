import test from "node:test";
import assert from "node:assert";
import { getActionForKey, KeybindingManager, DEFAULT_KEYBINDINGS } from "../extension/src/keybindings.js";

test("getActionForKey maps GlazeWM shortcuts to correct actions", () => {
  assert.strictEqual(getActionForKey("<Alt>j"), "focus-left");
  assert.strictEqual(getActionForKey("<Alt><Shift>j"), "swap-left");
  assert.strictEqual(getActionForKey("<Alt>p"), "resize-width-grow");
  assert.strictEqual(getActionForKey("<Alt>u"), "resize-width-shrink");
  assert.strictEqual(getActionForKey("<Alt><Shift>space"), "toggle-float");
  assert.strictEqual(getActionForKey("<Alt>v"), "toggle-split-direction");
  assert.strictEqual(getActionForKey("<Alt>f"), "toggle-fullscreen");
  assert.strictEqual(getActionForKey("<Alt>1"), "switch-workspace-1");
  assert.strictEqual(getActionForKey("<Alt><Shift>1"), "move-to-workspace-1");
});

test("KeybindingManager registers and unregisters all bindings", () => {
  const registered = [];
  const removed = [];
  let nextActionId = 1;

  const mockWm = {
    addKeybinding: (name, settings, flags, modes, handler) => {
      registered.push({ name, handler });
      return nextActionId++;
    },
    removeKeybinding: (name) => {
      removed.push(name);
    },
  };

  const mockSettings = {};
  const mockHandlers = {
    "focus-left": () => {},
    "swap-left": () => {},
  };

  const manager = new KeybindingManager({
    settings: mockSettings,
    wm: mockWm,
    handlers: mockHandlers,
  });

  manager.enable();
  assert.ok(registered.length >= DEFAULT_KEYBINDINGS.length);
  assert.ok(registered.some((b) => b.name === "focus-left"));

  manager.disable();
  assert.strictEqual(removed.length, registered.length);
});

test("renamed schema keys keep their actions and only accepted bindings are removed", () => {
  const renamed = [
    ["glazewm-toggle-fullscreen", "toggle-fullscreen"],
    ...Array.from({ length: 9 }, (_, i) => [`glazewm-move-to-workspace-${i + 1}`, `move-to-workspace-${i + 1}`]),
  ];
  for (const [schemaKey, action] of renamed) {
    const entries = DEFAULT_KEYBINDINGS.filter((b) => b.schemaKey === schemaKey);
    assert.strictEqual(entries.length, 1, schemaKey);
    assert.strictEqual(entries[0].action, action, schemaKey);
  }

  const attempts = [];
  const removed = [];
  const invoked = [];
  const mockWm = {
    addKeybinding: (name, settings, flags, modes, handler) => {
      attempts.push({ name, handler });
      return name === "toggle-recent-workspace" ? 0 : attempts.length;
    },
    removeKeybinding: (name) => removed.push(name),
  };
  const handlers = Object.fromEntries(
    DEFAULT_KEYBINDINGS.map(({ action }) => [action, (name) => invoked.push([action, name])])
  );

  const manager = new KeybindingManager({ settings: {}, wm: mockWm, handlers });
  manager.enable();
  assert.deepStrictEqual(
    attempts.map((a) => a.name),
    DEFAULT_KEYBINDINGS.map((b) => b.schemaKey)
  );
  assert.strictEqual(attempts.some((a) => a.name === "toggle-fullscreen"), false);
  assert.strictEqual(attempts.some((a) => a.name === "move-to-workspace-1"), false);

  for (const { name, handler } of attempts) {
    if (name !== "toggle-recent-workspace") handler();
  }
  assert.deepStrictEqual(
    invoked,
    DEFAULT_KEYBINDINGS
      .filter((b) => b.action !== "toggle-recent-workspace")
      .map((b) => [b.action, b.action])
  );

  manager.disable();
  assert.deepStrictEqual(
    removed,
    attempts.map((a) => a.name).filter((name) => name !== "toggle-recent-workspace")
  );
});

test("one-shot actions ignore autorepeat", () => {
  const sentinel = 0x1234;
  const flags = new Map();
  const mockWm = {
    addKeybinding: (name, settings, bindingFlags) => {
      flags.set(name, bindingFlags);
      return flags.size;
    },
    removeKeybinding: () => {},
  };
  const manager = new KeybindingManager({
    settings: {},
    wm: mockWm,
    handlers: {},
    ignoreAutorepeat: sentinel,
  });
  manager.enable();

  const repeatable = new Set([
    "focus-left", "focus-right",
    "swap-left", "swap-right", "swap-up", "swap-down",
    "resize-width-shrink", "resize-width-grow",
    "resize-height-shrink", "resize-height-grow",
  ]);
  assert.strictEqual(flags.size, DEFAULT_KEYBINDINGS.length);
  for (const binding of DEFAULT_KEYBINDINGS) {
    assert.strictEqual(
      flags.get(binding.schemaKey),
      repeatable.has(binding.action) ? 0 : sentinel,
      binding.action
    );
  }
});

test("KeybindingManager catches handler exceptions without crashing compositor", () => {
  let registeredHandler = null;
  const mockWm = {
    addKeybinding: (name, settings, flags, modes, handler) => {
      if (name === "focus-left") registeredHandler = handler;
    },
    removeKeybinding: () => {},
  };

  const manager = new KeybindingManager({
    settings: {},
    wm: mockWm,
    handlers: {
      "focus-left": () => {
        throw new Error("Simulated keybinding handler error");
      },
    },
  });

  manager.enable();
  assert.ok(registeredHandler);
  assert.doesNotThrow(() => registeredHandler());
});
