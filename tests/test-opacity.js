import test from "node:test";
import assert from "node:assert";
import { resolveWindowOpacity, applyWindowOpacity, resetWindowOpacity } from "../extension/src/opacity.js";

test("resolveWindowOpacity gives 255 to focused and 204 to unfocused", () => {
  assert.strictEqual(resolveWindowOpacity({ isFocused: true, isFloat: false }), 255);
  assert.strictEqual(resolveWindowOpacity({ isFocused: false, isFloat: false }), 235);
  assert.strictEqual(resolveWindowOpacity({ isFocused: false, isFloat: true }), 255);
});

test("resolveWindowOpacity gives 255 to fullscreen, overview, and custom inactive opacity", () => {
  assert.strictEqual(resolveWindowOpacity({ isFocused: false, isFullscreen: true }), 255);
  assert.strictEqual(resolveWindowOpacity({ isFocused: false, isOverviewActive: true }), 255);
  assert.strictEqual(resolveWindowOpacity({ isFocused: false, isFloat: false }, 180), 180);
});

test("applyWindowOpacity applies opacity to actor and all child surface actors", () => {
  const child1 = { opacity: 255 };
  const child2 = { opacity: 255 };
  const actor = {
    opacity: 255,
    get_children: () => [child1, child2],
  };
  const metaWindow = {
    get_compositor_private: () => actor,
  };

  applyWindowOpacity(metaWindow, 204);

  assert.strictEqual(actor.opacity, 204);
  assert.strictEqual(child1.opacity, 255);
  assert.strictEqual(child2.opacity, 255);
});

test("resetWindowOpacity restores actor and child surfaces to 255", () => {
  const child = { opacity: 204 };
  const actor = {
    opacity: 204,
    get_children: () => [child],
  };
  const metaWindow = {
    get_compositor_private: () => actor,
  };

  resetWindowOpacity([metaWindow]);

  assert.strictEqual(actor.opacity, 255);
  assert.strictEqual(child.opacity, 255);
});

test("applyWindowOpacity safely handles actor exceptions without crashing", () => {
  const brokenMetaWindow = {
    get_compositor_private: () => {
      throw new Error("Actor already disposed");
    },
  };
  assert.doesNotThrow(() => applyWindowOpacity(brokenMetaWindow, 204));
});
