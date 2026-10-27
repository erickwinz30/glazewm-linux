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
  assert.strictEqual(getActionForKey("<Alt>t"), "toggle-tiling");
  assert.strictEqual(getActionForKey("<Alt>f"), "toggle-fullscreen");
  assert.strictEqual(getActionForKey("<Alt>1"), "switch-workspace-1");
  assert.strictEqual(getActionForKey("<Alt><Shift>1"), "move-to-workspace-1");
});

test("KeybindingManager registers and unregisters all bindings", () => {
  const registered = [];
  const removed = [];

  const mockWm = {
    addKeybinding: (name, settings, flags, modes, handler) => {
      registered.push({ name, handler });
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
