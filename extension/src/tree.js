/**
 * Pure BSP Tree Model for GlazeWM GNOME Extension.
 * Zero GNOME/DOM dependencies; runs in GJS and Node.js.
 */

export const NODE_TYPES = Object.freeze({
  ROOT: "ROOT",
  MONITOR: "MONITOR",
  WORKSPACE: "WORKSPACE",
  CON: "CON",
  WINDOW: "WINDOW",
});

export const LAYOUT_TYPES = Object.freeze({
  HSPLIT: "horizontal",
  VSPLIT: "vertical",
});

export class Node {
  constructor(parent = null, type = NODE_TYPES.CON, id = "", layout = LAYOUT_TYPES.HSPLIT) {
    this.parent = parent;
    this.type = type;
    this.id = id;
    this.layout = layout;
    this.children = [];
    this.percent = 1.0;
    this.window = null;
  }

  addChild(node, index = -1) {
    node.parent = this;
    if (index >= 0 && index < this.children.length) {
      this.children.splice(index, 0, node);
    } else {
      this.children.push(node);
    }
    return node;
  }

  removeChild(node) {
    const idx = this.children.indexOf(node);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      node.parent = null;
      return true;
    }
    return false;
  }

  getSiblings() {
    if (!this.parent) return [];
    return this.parent.children.filter((child) => child !== this);
  }

  isTiling() {
    return this.type === NODE_TYPES.WINDOW || this.type === NODE_TYPES.CON;
  }

  contains(node) {
    let curr = node;
    while (curr) {
      if (curr === this) return true;
      curr = curr.parent;
    }
    return false;
  }
}

export class Tree {
  constructor() {
    this.root = new Node(null, NODE_TYPES.ROOT, "root");
  }

  createNode(parent, type, id, layout = LAYOUT_TYPES.HSPLIT) {
    const node = new Node(parent, type, id, layout);
    if (!parent && type === NODE_TYPES.ROOT) {
      this.root = node;
    } else if (parent) {
      parent.addChild(node);
      this._normalizePercents(parent);
    }
    return node;
  }
  insertWindow(parent, windowId, position = "after", refNode = null) {
    const node = new Node(parent, NODE_TYPES.WINDOW, windowId);
    let insertIdx = -1;
    if (refNode && parent.children.includes(refNode)) {
      const refIdx = parent.children.indexOf(refNode);
      insertIdx = position === "before" ? refIdx : refIdx + 1;
    }
    parent.addChild(node, insertIdx);

    const tilingChildren = parent.children.filter((c) => c.isTiling());
    if (tilingChildren.length > 0) {
      const share = 1.0 / tilingChildren.length;
      tilingChildren.forEach((c) => (c.percent = share));
    }

    return node;
  }

  removeNode(node) {
    const parent = node.parent;
    if (!parent) return false;

    parent.removeChild(node);
    if (parent.children.length > 0) {
      this._normalizePercents(parent);
    }

    // Collapse empty CON containers if not ROOT or WORKSPACE
    if (
      parent.type === NODE_TYPES.CON &&
      parent.children.length === 0 &&
      parent.parent
    ) {
      this.removeNode(parent);
    }

    return true;
  }

  swapNodes(nodeA, nodeB) {
    const parentA = nodeA.parent;
    const parentB = nodeB.parent;
    if (!parentA || !parentB) return false;

    const idxA = parentA.children.indexOf(nodeA);
    const idxB = parentB.children.indexOf(nodeB);
    if (idxA === -1 || idxB === -1) return false;

    if (parentA === parentB) {
      const tempPercent = nodeA.percent;
      nodeA.percent = nodeB.percent;
      nodeB.percent = tempPercent;
      parentA.children[idxA] = nodeB;
      parentA.children[idxB] = nodeA;
    } else {
      parentA.children[idxA] = nodeB;
      nodeB.parent = parentA;
      parentB.children[idxB] = nodeA;
      nodeA.parent = parentB;
      this._normalizePercents(parentA);
      this._normalizePercents(parentB);
    }
    return true;
  }

  findNodeByWindowId(windowId) {
    return this.findNode((node) => node.type === NODE_TYPES.WINDOW && node.id === windowId);
  }

  findNode(predicate, current = this.root) {
    if (predicate(current)) return current;
    for (const child of current.children) {
      const found = this.findNode(predicate, child);
      if (found) return found;
    }
    return null;
  }

  getWindows(current = this.root) {
    const list = [];
    if (current.type === NODE_TYPES.WINDOW) {
      list.push(current);
    }
    for (const child of current.children) {
      list.push(...this.getWindows(child));
    }
    return list;
  }

  _normalizePercents(parent) {
    const tilingChildren = parent.children.filter((c) => c.isTiling());
    if (tilingChildren.length === 0) return;

    const sum = tilingChildren.reduce((acc, c) => acc + (c.percent || 0), 0);
    if (sum <= 0.0001) {
      const share = 1.0 / tilingChildren.length;
      tilingChildren.forEach((c) => (c.percent = share));
    } else {
      tilingChildren.forEach((c) => (c.percent = (c.percent || 1.0) / sum));
    }
  }
}

/**
 * Finds ancestor container suitable for resizing in the specified direction.
 * Climbs tree to find parent with matching layout orientation having >= 1 tiling siblings.
 */
export function findContainerToResize(focusNode, isWidthResize) {
  const targetLayout = isWidthResize ? LAYOUT_TYPES.HSPLIT : LAYOUT_TYPES.VSPLIT;
  let current = focusNode;

  while (current && current.parent) {
    const parent = current.parent;
    if (parent.layout === targetLayout) {
      const siblings = parent.children.filter((c) => c !== current && c.isTiling());
      if (siblings.length >= 1) {
        return current;
      }
    }
    current = parent;
  }
  return null;
}

/**
 * GlazeWM resize_tiling_container algorithm.
 * Proportional resizing conserving sum of sibling percentages at strictly 1.0.
 */
export function resizeTilingNode(targetNode, delta, minSize = 0.05) {
  const parent = targetNode?.parent;
  if (!parent) return;

  const tilingSiblings = parent.children.filter(
    (c) => c !== targetNode && c.isTiling()
  );
  if (tilingSiblings.length === 0) return;

  const maxTargetSize = 1.0 - tilingSiblings.length * minSize;
  const currentSize = targetNode.percent;
  const rawTargetSize = currentSize + delta;
  const clampedTargetSize = Math.max(minSize, Math.min(maxTargetSize, rawTargetSize));

  const sizeDelta = clampedTargetSize - currentSize;
  if (Math.abs(sizeDelta) < 0.0001) return;

  targetNode.percent = clampedTargetSize;

  let availableSize = 0.0;
  for (const sibling of tilingSiblings) {
    availableSize += Math.max(0.0, sibling.percent - minSize);
  }

  if (availableSize > 0.0) {
    for (const sibling of tilingSiblings) {
      const resizeFactor = (sibling.percent - minSize) / availableSize;
      sibling.percent = Math.max(minSize, sibling.percent - resizeFactor * sizeDelta);
    }
  } else {
    const equalShare = sizeDelta / tilingSiblings.length;
    for (const sibling of tilingSiblings) {
      sibling.percent = Math.max(minSize, sibling.percent - equalShare);
    }
  }

  // Normalize sum strictly to 1.0
  const allTiling = parent.children.filter((c) => c.isTiling());
  const total = allTiling.reduce((sum, c) => sum + c.percent, 0.0);
  if (total > 0.0 && Math.abs(total - 1.0) > 0.0001) {
    for (const c of allTiling) {
      c.percent = c.percent / total;
    }
  }
}
