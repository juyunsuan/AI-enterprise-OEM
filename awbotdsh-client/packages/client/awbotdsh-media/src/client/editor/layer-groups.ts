/**
 * Dependency-free, DOM-free tree helpers for layer groups in the image
 * editor. Groups form a forest through `parentId`; every function reads the
 * input array without mutating it and never touches a canvas or the DOM.
 *
 * Ids are expected to be unique; when they are not, lookups see the last node
 * with that id and a move reparents every node carrying it. A `parentId` that names no group is a broken chain: an
 * orphan renders as a root, while depth, visibility, and opacity across that
 * chain resolve to their "missing" value. A cycle never loops: lookups return
 * their "missing" value and flattening emits each node at most once.
 */

/** One group in the layer tree. `opacity` is a percentage (0..100). */
export interface GroupNode {
  id: string
  name: string
  parentId: string | null
  visible: boolean
  opacity: number
  expanded: boolean
  /** Canvas globalCompositeOperation; defaults to source-over when absent. */
  blendMode?: string
}

function indexById(groups: GroupNode[]): Map<string, GroupNode> {
  return new Map(groups.map(group => [group.id, group] as const))
}

function childrenIndex(groups: GroupNode[]): Map<string, GroupNode[]> {
  const children = new Map<string, GroupNode[]>()
  for (const group of groups) {
    if (group.parentId === null) continue
    const siblings = children.get(group.parentId)
    if (siblings === undefined) children.set(group.parentId, [group])
    else siblings.push(group)
  }
  return children
}

/** Opacity percentage as a 0..1 factor, clamped to the valid range. */
function opacityFactor(opacity: number): number {
  return Math.min(1, Math.max(0, opacity / 100))
}

/**
 * Direct children of `parentId` in input order. Pass null for the roots.
 * The returned array is new; its entries are the input nodes themselves, not
 * copies, and a missing parent yields an empty array.
 */
export function groupChildren(groups: GroupNode[], parentId: string | null): GroupNode[] {
  return groups.filter(group => group.parentId === parentId)
}

/**
 * Number of `parentId` hops up to a root, so a root group is 0. Returns -1
 * for a missing id, a broken ancestor chain (dangling parent), or a cycle.
 */
export function groupDepth(groups: GroupNode[], id: string): number {
  const byId = indexById(groups)
  const seen = new Set<string>()
  let current = id
  let depth = 0
  for (;;) {
    if (seen.has(current)) return -1
    seen.add(current)
    const node = byId.get(current)
    if (node === undefined) return -1
    if (node.parentId === null) return depth
    depth += 1
    current = node.parentId
  }
}

/**
 * Ids below `id` in depth-first pre-order, excluding the group itself and
 * visiting siblings in input order. A missing id or a cycle yields only what
 * is reachable exactly once; a self-parenting group yields an empty array.
 */
export function descendantGroupIds(groups: GroupNode[], id: string): string[] {
  const byId = indexById(groups)
  if (!byId.has(id)) return []
  const children = childrenIndex(groups)
  const seen = new Set<string>([id])
  const order: string[] = []
  const visit = (parentId: string): void => {
    for (const child of children.get(parentId) ?? []) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      order.push(child.id)
      visit(child.id)
    }
  }
  visit(id)
  return order
}

/**
 * Rows to render in a layers panel: depth-first order with every descendant
 * of a collapsed group omitted. A group itself stays visible even when
 * collapsed; ancestors that are missing or cyclic hide the row.
 */
export function visibleGroupRows(groups: GroupNode[]): GroupNode[] {
  const byId = indexById(groups)
  return flattenGroups(groups).filter((group) => {
    const seen = new Set<string>()
    let parentId = group.parentId
    while (parentId !== null) {
      if (seen.has(parentId)) return false
      seen.add(parentId)
      const parent = byId.get(parentId)
      if (parent === undefined || !parent.expanded) return false
      parentId = parent.parentId
    }
    return true
  })
}

/**
 * Whether `id` can be reparented to `newParentId` (null = root without
 * cycling or orphaning the subtree). False when `id` is missing, when
 * `newParentId` names the group itself or one of its descendants, and when
 * `newParentId` names no group. A no-op move to the current parent is valid.
 */
export function canMoveGroup(groups: GroupNode[], id: string, newParentId: string | null): boolean {
  const byId = indexById(groups)
  if (!byId.has(id)) return false
  if (newParentId === null) return true
  if (newParentId === id || !byId.has(newParentId)) return false
  return !descendantGroupIds(groups, id).includes(newParentId)
}

/**
 * Reparents `id` to `newParentId`, returning a new array in the input order.
 * Unchanged nodes are shared by reference and the moved node is replaced by a
 * shallow copy; the input is never mutated. An invalid or cycle-creating move
 * returns a new array with the same nodes.
 */
export function moveGroup(groups: GroupNode[], id: string, newParentId: string | null): GroupNode[] {
  if (!canMoveGroup(groups, id, newParentId)) return groups.slice()
  return groups.map(group => (group.id === id ? { ...group, parentId: newParentId } : group))
}

/**
 * Render order: depth-first, each parent immediately followed by its children
 * and siblings in input order. Orphans (dangling `parentId`) join the roots in
 * input order; groups reachable only through a cycle follow afterwards. Each
 * node appears at most once, and the entries are the input nodes themselves.
 */
export function flattenGroups(groups: GroupNode[]): GroupNode[] {
  const byId = indexById(groups)
  const children = childrenIndex(groups)
  const visited = new Set<string>()
  const ordered: GroupNode[] = []
  const visit = (group: GroupNode): void => {
    if (visited.has(group.id)) return
    visited.add(group.id)
    ordered.push(group)
    for (const child of children.get(group.id) ?? []) visit(child)
  }
  for (const group of groups) {
    if (group.parentId === null || !byId.has(group.parentId)) visit(group)
  }
  for (const group of groups) visit(group)
  return ordered
}

/**
 * Whether the group and all its ancestors are visible. A missing id, a broken
 * ancestor chain, or a cycle is false; the group's own flag counts.
 */
export function effectiveGroupVisibility(groups: GroupNode[], id: string): boolean {
  const byId = indexById(groups)
  const seen = new Set<string>()
  let current: string | null = id
  while (current !== null) {
    if (seen.has(current)) return false
    seen.add(current)
    const node = byId.get(current)
    if (node === undefined || !node.visible) return false
    current = node.parentId
  }
  return true
}

/**
 * Product of the group's and its ancestors' `opacity / 100`, clamped to
 * 0..1. Each percentage is clamped to 0..100 before multiplying. A missing
 * id, a broken ancestor chain, or a cycle is 0.
 */
export function effectiveGroupOpacity(groups: GroupNode[], id: string): number {
  const byId = indexById(groups)
  const seen = new Set<string>()
  let current: string | null = id
  let product = 1
  while (current !== null) {
    if (seen.has(current)) return 0
    seen.add(current)
    const node = byId.get(current)
    if (node === undefined) return 0
    product *= opacityFactor(node.opacity)
    current = node.parentId
  }
  return Math.min(1, Math.max(0, product))
}

/** One row of the combined layer tree: a layer leaf or a group folder. */
export type LayerTreeRow<L> =
  | {
    readonly kind: 'layer'
    readonly layer: L
    /** Depth in the tree: 0 for root layers, 1 for a root group's members, … */
    readonly depth: number
    /** Group the layer belongs to, or null at the root. */
    readonly groupId: string | null
  }
  | {
    readonly kind: 'group'
    readonly group: GroupNode
    /** Depth in the tree: 0 for root groups. */
    readonly depth: number
    /** Number of layers directly inside this group. */
    readonly layerCount: number
    /** Number of layers in this group and every nested group. */
    readonly totalLayers: number
    /** Whether this group has child groups of its own. */
    readonly hasChildGroups: boolean
  }

/**
 * Build the Photoshop-style layer tree for the layers panel.
 *
 * Top-level layers and top-level groups are emitted in panel order (topmost
 * first, matching the existing reversed layer list); a group row is followed
 * by its child groups and its member layers, each indented one level. The
 * contents of a collapsed group are omitted while the folder row stays.
 * Layers whose `groupId` names a missing group render at the root instead of
 * disappearing, matching how the canvas treats orphans.
 * @param layers - document layers in bottom-to-top order (as stored on the doc).
 * @param groups - document groups.
 * @returns the rows to render, top to bottom as the panel shows them.
 */
export function layerTreeRows<L extends { readonly id: string; readonly groupId?: string | null }>(
  layers: readonly L[],
  groups: readonly GroupNode[],
): LayerTreeRow<L>[] {
  // 面板自上而下显示：顶层项按图层堆叠顺序倒序，组内的成员同样倒序。
  const orderedLayers = [...layers].reverse()
  const orderedGroups = [...groups].reverse()
  const groupIds = new Set(orderedGroups.map(group => group.id))
  const byId = indexById([...groups])
  const children = childrenIndex([...groups])
  const rows: LayerTreeRow<L>[] = []
  const emittedLayers = new Set<string>()
  const emittedGroups = new Set<string>()

  const membersOf = (groupId: string): L[] =>
    orderedLayers.filter(layer => layer.groupId === groupId)

  const emitGroup = (group: GroupNode, depth: number): void => {
    if (emittedGroups.has(group.id)) return
    emittedGroups.add(group.id)
    const members = membersOf(group.id)
    const childGroups = (children.get(group.id) ?? []).filter(item => !emittedGroups.has(item.id))
    const counts = groupMemberCounts(orderedLayers, orderedGroups, group.id)
    rows.push({
      kind: 'group',
      group,
      depth,
      layerCount: members.length,
      totalLayers: counts.totalLayers,
      hasChildGroups: childGroups.length > 0,
    })
    if (!group.expanded) return
    for (const child of childGroups) emitGroup(child, depth + 1)
    for (const member of members) emitLayer(member, depth + 1, group.id)
  }

  const emitLayer = (layer: L, depth: number, groupId: string | null): void => {
    if (emittedLayers.has(layer.id)) return
    emittedLayers.add(layer.id)
    rows.push({ kind: 'layer', layer, depth, groupId })
  }

  // 先遍历顶层项（根部图层与根部组），再处理没有任何图层的空组。
  const orderedItems: Array<
    { readonly kind: 'layer'; readonly layer: L }
    | { readonly kind: 'group'; readonly group: GroupNode }
  > = []
  for (const layer of orderedLayers) {
    const groupId = layer.groupId && groupIds.has(layer.groupId) ? layer.groupId : null
    if (groupId === null) {
      orderedItems.push({ kind: 'layer', layer })
      continue
    }
    const root = rootGroupOf(byId, groupId)
    if (!root) continue
    if (orderedItems.some(item => item.kind === 'group' && item.group.id === root.id)) continue
    orderedItems.push({ kind: 'group', group: root })
  }
  for (const group of groups) {
    const isRoot = group.parentId === null || !byId.has(group.parentId)
    if (!isRoot) continue
    if (orderedItems.some(item => item.kind === 'group' && item.group.id === group.id)) continue
    orderedItems.push({ kind: 'group', group })
  }
  for (const item of orderedItems) {
    if (item.kind === 'layer') emitLayer(item.layer, 0, null)
    else emitGroup(item.group, 0)
  }
  return rows
}

/** Topmost ancestor of `groupId` (the group itself when it has no parent). */
function rootGroupOf(byId: Map<string, GroupNode>, groupId: string): GroupNode | undefined {
  const seen = new Set<string>()
  let current = byId.get(groupId)
  while (current && current.parentId !== null) {
    if (seen.has(current.id)) return current
    seen.add(current.id)
    const parent = byId.get(current.parentId)
    if (!parent) return current
    current = parent
  }
  return current
}

/**
 * Row carrying a collapsed group's item count, so a closed folder states how
 * many layers and child folders it hides without expanding.
 * @param groups - document groups.
 * @param layers - document layers.
 * @param groupId - group to count.
 * @returns direct layer count plus the total layer count of the whole subtree.
 */
export function groupMemberCounts(
  layers: readonly { readonly groupId?: string | null }[],
  groups: readonly GroupNode[],
  groupId: string,
): { directLayers: number; totalLayers: number } {
  const descendants = new Set([groupId, ...descendantGroupIds([...groups], groupId)])
  let directLayers = 0
  let totalLayers = 0
  for (const layer of layers) {
    if (!layer.groupId || !descendants.has(layer.groupId)) continue
    totalLayers += 1
    if (layer.groupId === groupId) directLayers += 1
  }
  return { directLayers, totalLayers }
}
