/**
 * GlazeWM Keybindings Manager & Action Dispatcher.
 * Coordinates Meta.KeyBinding registration with GNOME Shell's Main.wm.
 */

export const DEFAULT_KEYBINDINGS = [
  // Directional Focus
  { schemaKey: "focus-left", action: "focus-left", shortcut: "<Alt>j" },
  { schemaKey: "focus-right", action: "focus-right", shortcut: "<Alt>l" },

  // Directional Swap
  { schemaKey: "move-left", action: "swap-left", shortcut: "<Alt><Shift>j" },
  { schemaKey: "move-right", action: "swap-right", shortcut: "<Alt><Shift>l" },
  { schemaKey: "move-up", action: "swap-up", shortcut: "<Alt><Shift>i" },
  { schemaKey: "move-down", action: "swap-down", shortcut: "<Alt><Shift>k" },

  // Proportional Resize
  { schemaKey: "resize-width-shrink", action: "resize-width-shrink", shortcut: "<Alt>u" },
  { schemaKey: "resize-width-grow", action: "resize-width-grow", shortcut: "<Alt>p" },
  { schemaKey: "resize-height-shrink", action: "resize-height-shrink", shortcut: "<Alt>i" },
  { schemaKey: "resize-height-grow", action: "resize-height-grow", shortcut: "<Alt>o" },

  // Toggles & Window State
  { schemaKey: "toggle-floating", action: "toggle-float", shortcut: "<Alt><Shift>space" },
  { schemaKey: "toggle-split-direction", action: "toggle-split-direction", shortcut: "<Alt>v" },
  { schemaKey: "toggle-tiling", action: "toggle-tiling", shortcut: "" },
  { schemaKey: "glazewm-toggle-fullscreen", action: "toggle-fullscreen", shortcut: "<Alt>f" },
  { schemaKey: "toggle-minimize", action: "toggle-minimize", shortcut: "<Alt>m" },
  { schemaKey: "close-window", action: "close-window", shortcut: "<Alt><Shift>q" },

  // Workspaces 1..9
  { schemaKey: "switch-workspace-1", action: "switch-workspace-1", shortcut: "<Alt>1" },
  { schemaKey: "switch-workspace-2", action: "switch-workspace-2", shortcut: "<Alt>2" },
  { schemaKey: "switch-workspace-3", action: "switch-workspace-3", shortcut: "<Alt>3" },
  { schemaKey: "switch-workspace-4", action: "switch-workspace-4", shortcut: "<Alt>4" },
  { schemaKey: "switch-workspace-5", action: "switch-workspace-5", shortcut: "<Alt>5" },
  { schemaKey: "switch-workspace-6", action: "switch-workspace-6", shortcut: "<Alt>6" },
  { schemaKey: "switch-workspace-7", action: "switch-workspace-7", shortcut: "<Alt>7" },
  { schemaKey: "switch-workspace-8", action: "switch-workspace-8", shortcut: "<Alt>8" },
  { schemaKey: "switch-workspace-9", action: "switch-workspace-9", shortcut: "<Alt>9" },

  // Move to Workspaces 1..9
  { schemaKey: "glazewm-move-to-workspace-1", action: "move-to-workspace-1", shortcut: "<Alt><Shift>1" },
  { schemaKey: "glazewm-move-to-workspace-2", action: "move-to-workspace-2", shortcut: "<Alt><Shift>2" },
  { schemaKey: "glazewm-move-to-workspace-3", action: "move-to-workspace-3", shortcut: "<Alt><Shift>3" },
  { schemaKey: "glazewm-move-to-workspace-4", action: "move-to-workspace-4", shortcut: "<Alt><Shift>4" },
  { schemaKey: "glazewm-move-to-workspace-5", action: "move-to-workspace-5", shortcut: "<Alt><Shift>5" },
  { schemaKey: "glazewm-move-to-workspace-6", action: "move-to-workspace-6", shortcut: "<Alt><Shift>6" },
  { schemaKey: "glazewm-move-to-workspace-7", action: "move-to-workspace-7", shortcut: "<Alt><Shift>7" },
  { schemaKey: "glazewm-move-to-workspace-8", action: "move-to-workspace-8", shortcut: "<Alt><Shift>8" },
  { schemaKey: "glazewm-move-to-workspace-9", action: "move-to-workspace-9", shortcut: "<Alt><Shift>9" },

  // Recent Workspace
  { schemaKey: "toggle-recent-workspace", action: "toggle-recent-workspace", shortcut: "<Alt>y" },
];

const SHORTCUT_TO_ACTION = new Map();
for (const item of DEFAULT_KEYBINDINGS) {
  SHORTCUT_TO_ACTION.set(item.shortcut.toLowerCase(), item.action);
}

/**
 * Maps a shortcut string (e.g. "<Alt>j") to its GlazeWM action name.
 */
export function getActionForKey(key) {
  if (!key) return null;
  return SHORTCUT_TO_ACTION.get(key.trim().toLowerCase()) || null;
}

/**
 * Manages registration of keybindings with Main.wm.
 */
export class KeybindingManager {
  constructor({ settings, wm, handlers = {}, shellMode = 0, ignoreAutorepeat = 0 }) {
    this._settings = settings;
    this._wm = wm;
    this._handlers = handlers;
    this._shellMode = shellMode;
    this._ignoreAutorepeat = ignoreAutorepeat;
    this._registered = [];
  }

  enable() {
    this.disable();
    if (!this._wm || typeof this._wm.addKeybinding !== "function") return;

    for (const binding of DEFAULT_KEYBINDINGS) {
      const handler = () => {
        try {
          const fn =
            this._handlers[binding.action] ||
            this._handlers[binding.schemaKey];
          if (typeof fn === "function") {
            fn(binding.action);
          }
        } catch (err) {
          // Protect GNOME Shell from any handler exceptions
        }
      };

      const actionId = this._wm.addKeybinding(
        binding.schemaKey,
        this._settings,
        /^(focus|swap|resize)-/.test(binding.action) ? 0 : this._ignoreAutorepeat,
        this._shellMode,
        handler
      );
      if (actionId) this._registered.push(binding.schemaKey);
    }
  }

  disable() {
    if (!this._wm || typeof this._wm.removeKeybinding !== "function") return;

    for (const key of this._registered) {
      try {
        this._wm.removeKeybinding(key);
      } catch (err) {
        // Ignore unbind errors if already unregistered
      }
    }
    this._registered = [];
  }
}
