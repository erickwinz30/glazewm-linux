/**
 * Window Opacity Controller for GlazeWM GNOME Extension.
 * Handles unfocused window opacity (80% / 204) and Wayland surface translucency.
 */

/**
 * Resolves target opacity (0-255) for a window based on its current state.
 */
export function resolveWindowOpacity(state = {}, inactiveOpacity = 235) {
  const {
    isFocused = false,
    isFloat = false,
    isFullscreen = false,
    isOverviewActive = false,
  } = state;

  if (isFocused || isFloat || isFullscreen || isOverviewActive) {
    return 255;
  }
  return inactiveOpacity;
}

/**
 * Applies opacity to a MetaWindow's compositor actor and all child surface actors.
 * Setting child surface opacity guarantees Wayland client buffer transparency.
 */
export function applyWindowOpacity(metaWindow, opacity) {
  if (!metaWindow || typeof metaWindow.get_compositor_private !== "function") {
    return;
  }

  try {
    const actor = metaWindow.get_compositor_private();
    if (!actor) return;

    actor.opacity = opacity;

    // Keep child surface actors at 255 so Clutter scene graph does not compound/square opacity
    if (typeof actor.get_children === "function") {
      const children = actor.get_children();
      for (const child of children) {
        if (child && typeof child.opacity !== "undefined") {
          child.opacity = 255;
        }
      }
    }
  } catch (err) {
    // Protect against window or actor destruction during compositing
  }
}

/**
 * Updates opacity for a collection of MetaWindows.
 */
export function updateWindowOpacity(windows = [], focusMetaWindow = null, options = {}) {
  const {
    inactiveOpacity = 235,
    isOverviewActive = false,
    floatingSet = new Set(),
  } = options;

  for (const mw of windows) {
    if (!mw) continue;
    if (typeof mw.is_alive === "function" && !mw.is_alive()) continue;

    let isFocused = mw === focusMetaWindow;
    if (!isFocused && typeof mw.appears_focused === "function") {
      try {
        isFocused = mw.appears_focused();
      } catch (err) {
        isFocused = false;
      }
    } else if (!isFocused) {
      isFocused = Boolean(mw.appears_focused);
    }
    const isFloat =
      floatingSet.has(mw) ||
      (typeof mw.is_floating === "function" ? mw.is_floating() : false);

    const isFullscreen =
      typeof mw.is_fullscreen === "function" ? mw.is_fullscreen() : !!mw.fullscreen;

    const targetOpacity = resolveWindowOpacity(
      { isFocused, isFloat, isFullscreen, isOverviewActive },
      inactiveOpacity
    );

    applyWindowOpacity(mw, targetOpacity);
  }
}

/**
 * Restores 100% opacity (255) on all window actors and child surfaces.
 */
export function resetWindowOpacity(windows = []) {
  for (const mw of windows) {
    applyWindowOpacity(mw, 255);
  }
}
