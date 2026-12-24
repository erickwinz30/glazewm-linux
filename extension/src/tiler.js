/**
 * GlazeWM Layout Calculator & Multi-Monitor Geometry Processing.
 * Computes window geometries with inner and outer gaps.
 */

import { NODE_TYPES, LAYOUT_TYPES } from "./tree.js";

/**
 * Computes layout rectangle for all windows in the given container node.
 * @param {Node} containerNode - Workspace or container node to layout.
 * @param {{x: number, y: number, width: number, height: number}} workArea - Available monitor workarea.
 * @param {number} gapSize - Uniform gap in pixels.
 * @returns {Record<string, {x: number, y: number, width: number, height: number}>} Window ID to geometry map.
 */
export function computeLayout(containerNode, workArea, gapSize = 4) {
  const rects = {};
  if (!containerNode || !workArea) return rects;

  const innerArea = {
    x: workArea.x + gapSize,
    y: workArea.y + gapSize,
    width: Math.max(0, workArea.width - 2 * gapSize),
    height: Math.max(0, workArea.height - 2 * gapSize),
  };

  function subdivide(node, area) {
    if (node.type === NODE_TYPES.WINDOW) {
      rects[node.id] = {
        x: area.x,
        y: area.y,
        width: area.width,
        height: area.height,
      };
      return;
    }

    const tilingChildren = node.children.filter((c) => {
      if (!c.isTiling()) return false;
      const mw = c.window;
      if (mw) {
        if (typeof mw.is_minimized === "function" && mw.is_minimized()) return false;
        if (mw.minimized) return false;
      }
      return true;
    });
    if (tilingChildren.length === 0) return;

    if (tilingChildren.length === 1) {
      const child = tilingChildren[0];
      if (child.type === NODE_TYPES.WINDOW) {
        rects[child.id] = {
          x: area.x,
          y: area.y,
          width: area.width,
          height: area.height,
        };
        return;
      }
      subdivide(child, area);
      return;
    }

    const isHorizontal = node.layout === LAYOUT_TYPES.HSPLIT;
    const count = tilingChildren.length;
    const totalGaps = (count - 1) * gapSize;

    if (isHorizontal) {
      const availableWidth = Math.max(0, area.width - totalGaps);
      let currentX = area.x;
      let allocatedWidth = 0;

      for (let i = 0; i < count; i++) {
        const child = tilingChildren[i];
        let childWidth;
        if (i === count - 1) {
          childWidth = Math.max(0, availableWidth - allocatedWidth);
        } else {
          childWidth = Math.round(availableWidth * child.percent);
          allocatedWidth += childWidth;
        }

        const childArea = {
          x: currentX,
          y: area.y,
          width: childWidth,
          height: area.height,
        };
        subdivide(child, childArea);
        currentX += childWidth + gapSize;
      }
    } else {
      const availableHeight = Math.max(0, area.height - totalGaps);
      let currentY = area.y;
      let allocatedHeight = 0;

      for (let i = 0; i < count; i++) {
        const child = tilingChildren[i];
        let childHeight;
        if (i === count - 1) {
          childHeight = Math.max(0, availableHeight - allocatedHeight);
        } else {
          childHeight = Math.round(availableHeight * child.percent);
          allocatedHeight += childHeight;
        }

        const childArea = {
          x: area.x,
          y: currentY,
          width: area.width,
          height: childHeight,
        };
        subdivide(child, childArea);
        currentY += childHeight + gapSize;
      }
    }
  }

  subdivide(containerNode, innerArea);
  return rects;
}

export const MIN_FLOATING_WIDTH = 250;
export const MIN_FLOATING_HEIGHT = 140;
const FLOATING_SNAP_DISTANCE = 15;

/**
 * Resizes a floating window rect by a fraction of the monitor workarea.
 * Matches GlazeWM: shrink is refused when it would go below the minimum size.
 */
export function resizeFloatingRect(rect, delta, isWidth, workArea) {
  const base = isWidth ? workArea.width : workArea.height;
  const amount = Math.round(base * delta);
  const width = isWidth ? rect.width + amount : rect.width;
  const height = isWidth ? rect.height : rect.height + amount;

  if (amount < 0 && (width < MIN_FLOATING_WIDTH || height < MIN_FLOATING_HEIGHT)) {
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }

  return { x: rect.x, y: rect.y, width, height };
}

/**
 * Moves a floating window rect in a direction, snapping to workarea edges.
 * Step size shrinks as the window grows, like GlazeWM's floating move.
 */
export function moveFloatingRect(rect, direction, workArea) {
  const isHorizontal = direction === "left" || direction === "right";
  const sign = direction === "left" || direction === "up" ? -1 : 1;
  const areaStart = isHorizontal ? workArea.x : workArea.y;
  const areaLength = isHorizontal ? workArea.width : workArea.height;
  const winStart = isHorizontal ? rect.x : rect.y;
  const winLength = isHorizontal ? rect.width : rect.height;
  const areaEnd = areaStart + areaLength;
  const remaining = Math.max(0, areaLength - winLength);
  const step = Math.max(16, Math.round(remaining / 4));

  let start = winStart + sign * step;
  if (sign < 0 && start - FLOATING_SNAP_DISTANCE < areaStart) {
    start = areaStart;
  } else if (sign > 0 && start + winLength + FLOATING_SNAP_DISTANCE > areaEnd) {
    start = areaEnd - winLength;
  }
  start = Math.max(areaStart, Math.min(areaEnd - winLength, start));

  const result = {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  };
  if (isHorizontal) {
    result.x = start;
  } else {
    result.y = start;
  }
  return result;
}

/**
 * Resolves active monitor index for a MetaWindow.
 */
export function resolveMonitorForWindow(metaWindow, display) {
  if (metaWindow && typeof metaWindow.get_monitor === "function") {
    const mon = metaWindow.get_monitor();
    if (mon !== null && mon !== undefined && mon >= 0) {
      return mon;
    }
  }
  if (display && typeof display.get_primary_monitor === "function") {
    return display.get_primary_monitor();
  }
  return 0;
}

/**
 * Resolves workspace index for a MetaWindow, protecting against null workspace on secondary monitors.
 */
export function resolveWorkspaceIndex(metaWindow, display) {
  if (metaWindow && typeof metaWindow.get_workspace === "function") {
    const ws = metaWindow.get_workspace();
    if (ws && typeof ws.index === "function") {
      return ws.index();
    }
  }
  if (display && typeof display.get_workspace_manager === "function") {
    const mgr = display.get_workspace_manager();
    if (mgr && typeof mgr.get_active_workspace_index === "function") {
      return mgr.get_active_workspace_index();
    }
  }
  return 0;
}
/**
 * Detects windows that should be excluded from tiling as Picture-in-Picture.
 */
export function isPictureInPictureWindow(metaWindow) {
  if (!metaWindow) return false;

  const title = typeof metaWindow.get_title === "function"
    ? metaWindow.get_title()
    : metaWindow.title;

  if (typeof title === "string") {
    const t = title.trim().toLowerCase();
    if (
      t === "picture in picture" ||
      t === "picture-in-picture" ||
      t.includes("picture in picture") ||
      t.includes("picture-in-picture") ||
      t.endsWith(" - pip") ||
      t === "pip"
    ) {
      return true;
    }
  }

  const role = typeof metaWindow.get_role === "function"
    ? metaWindow.get_role()
    : metaWindow.role;
  if (typeof role === "string" && role.toLowerCase() === "pictureinpicture") {
    return true;
  }

  const isAbove = typeof metaWindow.is_above === "function"
    ? metaWindow.is_above()
    : Boolean(metaWindow.above);
  const isAllWorkspaces = typeof metaWindow.is_on_all_workspaces === "function"
    ? metaWindow.is_on_all_workspaces()
    : Boolean(metaWindow.on_all_workspaces);

  if (isAbove && isAllWorkspaces) {
    if (typeof metaWindow.get_frame_rect === "function") {
      const rect = metaWindow.get_frame_rect();
      if (rect && rect.width > 0 && rect.width < 960 && rect.height > 0 && rect.height < 600) {
        return true;
      }
    } else if (metaWindow._isPipAble === true) {
      return true;
    }
  }

  return false;
}

/**
 * Strict PiP evidence used only when pinning native Wayland windows.
 */
export function isPictureInPicturePinCandidate(metaWindow) {
  if (!metaWindow) return false;

  const title = typeof metaWindow.get_title === "function"
    ? metaWindow.get_title()
    : metaWindow.title;
  if (typeof title === "string") {
    const normalizedTitle = title.trim().toLowerCase().replace(/\s+/g, " ");
    if (normalizedTitle === "picture in picture" || normalizedTitle === "picture-in-picture") {
      return true;
    }
  }

  const role = typeof metaWindow.get_role === "function"
    ? metaWindow.get_role()
    : metaWindow.role;
  return typeof role === "string" && role.trim().toLowerCase() === "pictureinpicture";
}

/**
 * Checks whether a MetaWindow is eligible for tiling management.
 */
export function isWindowTileable(metaWindow) {
  if (!metaWindow) return false;
  if (typeof metaWindow.is_override_redirect === "function" && metaWindow.is_override_redirect()) {
    return false;
  }

  let winType = 0;
  if (typeof metaWindow.get_window_type === "function") {
    winType = metaWindow.get_window_type();
  } else if (typeof metaWindow.window_type === "function") {
    winType = metaWindow.window_type();
  } else if (typeof metaWindow.window_type === "number") {
    winType = metaWindow.window_type;
  }

  // Meta.WindowType.NORMAL is 0
  if (winType !== 0) {
    return false;
  }

  if (typeof metaWindow.get_transient_for === "function" && metaWindow.get_transient_for() !== null) {
    return false;
  }
  // Exclude Picture-in-Picture windows
  if (isPictureInPictureWindow(metaWindow)) {
    return false;
  }

  // Exclude sticky windows (all-workspace pinned windows, widgets)
  if (typeof metaWindow.is_on_all_workspaces === "function" && metaWindow.is_on_all_workspaces()) {
    return false;
  }
  if (typeof metaWindow.is_always_on_all_workspaces === "function" && metaWindow.is_always_on_all_workspaces()) {
    return false;
  }
  if (typeof metaWindow.is_skip_taskbar === "function" && metaWindow.is_skip_taskbar()) {
    return false;
  }

  return true;
}
