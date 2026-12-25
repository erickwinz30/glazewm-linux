import test from "node:test";
import assert from "node:assert";
import {
  resizeFloatingRect,
  moveFloatingRect,
  MIN_FLOATING_WIDTH,
  MIN_FLOATING_HEIGHT,
} from "../extension/src/tiler.js";

const workArea = { x: 0, y: 32, width: 1920, height: 1080 };

test("resizeFloatingRect grows width by percentage of workarea", () => {
  const rect = { x: 100, y: 100, width: 800, height: 600 };
  const resized = resizeFloatingRect(rect, 0.05, true, workArea);
  assert.strictEqual(resized.width, 800 + Math.round(1920 * 0.05));
  assert.strictEqual(resized.height, 600);
  assert.strictEqual(resized.x, 100);
  assert.strictEqual(resized.y, 100);
});

test("resizeFloatingRect grows height by percentage of workarea height", () => {
  const rect = { x: 100, y: 100, width: 800, height: 600 };
  const resized = resizeFloatingRect(rect, 0.05, false, workArea);
  assert.strictEqual(resized.height, 600 + Math.round(1080 * 0.05));
  assert.strictEqual(resized.width, 800);
});

test("resizeFloatingRect refuses to shrink below minimum dimensions", () => {
  const rect = { x: 100, y: 100, width: 260, height: 600 };
  const resized = resizeFloatingRect(rect, -0.05, true, workArea);
  assert.strictEqual(resized.width, 260);
  assert.ok(MIN_FLOATING_WIDTH >= 250);
  assert.ok(MIN_FLOATING_HEIGHT >= 140);
});

test("moveFloatingRect moves left and right by a proportional step", () => {
  const rect = { x: 500, y: 100, width: 800, height: 600 };
  const step = Math.max(16, Math.round((1920 - 800) / 4));

  const left = moveFloatingRect(rect, "left", workArea);
  assert.strictEqual(left.x, 500 - step);

  const right = moveFloatingRect(rect, "right", workArea);
  assert.strictEqual(right.x, 500 + step);
});

test("moveFloatingRect moves up and down by a proportional step", () => {
  const rect = { x: 500, y: 300, width: 800, height: 400 };
  const step = Math.max(16, Math.round((1080 - 400) / 4));

  const up = moveFloatingRect(rect, "up", workArea);
  assert.strictEqual(up.y, 300 - step);

  const down = moveFloatingRect(rect, "down", workArea);
  assert.strictEqual(down.y, 300 + step);
});

test("moveFloatingRect snaps to the workarea edge instead of overflowing", () => {
  const rect = { x: 1000, y: 100, width: 800, height: 600 };
  const moved = moveFloatingRect(rect, "right", workArea);
  assert.strictEqual(moved.x, workArea.width - rect.width);

  const leftRect = { x: 100, y: 100, width: 800, height: 600 };
  const left = moveFloatingRect(leftRect, "left", workArea);
  assert.strictEqual(left.x, workArea.x);
});

test("floating helpers accept Meta.Rectangle-like objects with getters", () => {
  class MetaRect {
    constructor(x, y, width, height) {
      this._x = x;
      this._y = y;
      this._width = width;
      this._height = height;
    }
    get x() { return this._x; }
    get y() { return this._y; }
    get width() { return this._width; }
    get height() { return this._height; }
  }
  const rect = new MetaRect(500, 300, 800, 600);

  const moved = moveFloatingRect(rect, "right", workArea);
  assert.strictEqual(moved.y, 300);
  assert.strictEqual(moved.width, 800);
  assert.strictEqual(moved.height, 600);

  const shrunk = resizeFloatingRect(new MetaRect(0, 0, 200, 100), -0.05, true, workArea);
  assert.strictEqual(shrunk.x, 0);
  assert.strictEqual(shrunk.y, 0);
  assert.strictEqual(shrunk.width, 200);
  assert.strictEqual(shrunk.height, 100);
});
