export interface Placement { top: number; left: number; maxHeight: number }

/**
 * Where a list opened from an anchor goes: below it, or above when it does not fit below and there is more
 * room above. Its height never exceeds the room on the chosen side, so it always stays inside the viewport,
 * scrolling inside when it is cut short. A 4 px gap separates it from the anchor and the viewport edges.
 * `minHeight` is the smallest useful rendered height, such as padding, border, and one row: with less room
 * than that on the chosen side the list cannot stay inside the viewport, so there is no placement.
 */
export function placeList(anchor: { top: number; bottom: number; left: number }, list: { width: number; height: number },
  viewport: { width: number; height: number }, minHeight = 0): Placement | null {
  const below = Math.max(0, viewport.height - anchor.bottom - 8);
  const above = Math.max(0, anchor.top - 8);
  const down = list.height <= below || below >= above;
  const room = down ? below : above;
  if (room < Math.min(minHeight, list.height)) return null;
  const maxHeight = Math.min(list.height, room);
  return {
    top: Math.max(4, Math.min(down ? anchor.bottom + 4 : anchor.top - 4 - maxHeight, viewport.height - 4 - maxHeight)),
    left: Math.max(4, Math.min(anchor.left, viewport.width - list.width - 4)),
    maxHeight,
  };
}
