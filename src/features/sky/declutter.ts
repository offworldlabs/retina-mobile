// Keeps the sky view's text labels readable: boxes that would overlap on screen are moved down or
// up by whole box heights, or hidden. Only the text boxes move; the marker points never do.

export type LabelBox = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  priority: number;
};

export type PlacedLabel = { id: string; x: number; y: number; shown: boolean };

/** How many box heights a label may move down, and then up, looking for a free place. */
const MAX_SHIFTS = 4;

type Rect = Pick<LabelBox, 'x' | 'y' | 'width' | 'height'>;

// Strict: rectangles that only touch along an edge share no area, so they do not overlap.
const overlaps = (a: Rect, b: Rect) =>
  Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) &&
  Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);

const clamp = (value: number, room: number) => Math.min(Math.max(value, 0), Math.max(0, room));

/**
 * Places the boxes by priority, higher first, ties by input order. A box keeps its place (clamped
 * into the bounds) unless it overlaps one already placed; then it tries one to four box heights
 * down, then one to four up, skipping any place outside the bounds. A box with no free place is
 * hidden at its clamped position and blocks nobody. The result lists every box in input order.
 */
export function declutter(
  boxes: LabelBox[],
  bounds: { width: number; height: number },
): PlacedLabel[] {
  const order = boxes
    .map((_, i) => i)
    .sort((a, b) => boxes[b].priority - boxes[a].priority || a - b);
  const result: PlacedLabel[] = new Array(boxes.length);
  const placed: Rect[] = [];
  for (const i of order) {
    const { id, width, height } = boxes[i];
    const x = clamp(boxes[i].x, bounds.width - width);
    const y = clamp(boxes[i].y, bounds.height - height);
    const tries = [y];
    for (let k = 1; k <= MAX_SHIFTS; k++) tries.push(y + k * height);
    for (let k = 1; k <= MAX_SHIFTS; k++) tries.push(y - k * height);
    const top = tries.find(
      (t, n) =>
        (n === 0 || (t >= 0 && t + height <= bounds.height)) &&
        !placed.some((p) => overlaps(p, { x, y: t, width, height })),
    );
    if (top !== undefined) placed.push({ x, y: top, width, height });
    result[i] = { id, x, y: top ?? y, shown: top !== undefined };
  }
  return result;
}
