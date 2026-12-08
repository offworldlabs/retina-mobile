/** How much to keep clear on each side of the canvas, in points. */
export type Room = { top: number; right: number; bottom: number; left: number };

const RADIANS = Math.PI / 180;

// An empty range (a canvas smaller than its room) has no valid place; its middle is the fairest.
const clamp = (value: number, low: number, high: number) =>
  low > high ? (low + high) / 2 : Math.min(high, Math.max(low, value));

/**
 * Where the centre of the arrow goes: on the ellipse inside `room` that runs round the canvas, in
 * the direction `angle` (degrees clockwise from the screen's up edge) seen from the canvas centre.
 * Angle 0 is the top of the ellipse and 90 its right end.
 */
export function arrowAnchor(
  angle: number,
  size: { width: number; height: number },
  room: Room,
): { x: number; y: number } {
  const cx = size.width / 2;
  const cy = size.height / 2;
  // The smaller room on each axis, so the ellipse clears both sides; never below 1, so a canvas
  // that is all room still has an ellipse to divide by.
  const a = Math.max(1, cx - Math.max(room.left, room.right));
  const b = Math.max(1, cy - Math.max(room.top, room.bottom));
  const dx = Math.sin(angle * RADIANS);
  const dy = -Math.cos(angle * RADIANS);
  // (dx, dy) is a unit vector, so the root below is never 0.
  const t = 1 / Math.sqrt((dx / a) ** 2 + (dy / b) ** 2);
  return {
    x: clamp(cx + t * dx, room.left, size.width - room.right),
    y: clamp(cy + t * dy, room.top, size.height - room.bottom),
  };
}
