export type FocusDirection = 'up' | 'down' | 'left' | 'right';

export type Box = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export type SpatialCandidate<T> = {
  item: T;
  box: Box;
};

const center = (box: Box) => ({
  x: box.left + box.width / 2,
  y: box.top + box.height / 2,
});

const overlap = (startA: number, endA: number, startB: number, endB: number) =>
  Math.max(0, Math.min(endA, endB) - Math.max(startA, startB));

/**
 * Pick the nearest focusable element in the pressed direction. Candidates are
 * scored by distance along the direction plus a smaller penalty for drifting
 * sideways, so a card two rows down is not chosen over the card next to the
 * current one. Works for card grids, not just DOM order.
 */
export const pickSpatialTarget = <T>(
  active: Box | null,
  candidates: Array<SpatialCandidate<T>>,
  direction: FocusDirection,
): T | null => {
  if (candidates.length === 0) {
    return null;
  }
  if (!active) {
    return candidates[0].item;
  }
  const origin = center(active);
  const horizontal = direction === 'left' || direction === 'right';
  const positive = direction === 'right' || direction === 'down';

  let best: T | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const candidate of candidates) {
    const box = candidate.box;
    if (
      box.left === active.left &&
      box.top === active.top &&
      box.width === active.width &&
      box.height === active.height
    ) {
      continue;
    }
    const point = center(box);
    const along = horizontal ? point.x - origin.x : point.y - origin.y;
    if (positive ? along <= 2 : along >= -2) {
      continue;
    }

    const perpendicular = horizontal
      ? Math.abs(point.y - origin.y)
      : Math.abs(point.x - origin.x);
    // Overlapping rows/columns feel aligned; heavily discount their offset.
    const aligned = horizontal
      ? overlap(active.top, active.bottom, box.top, box.bottom) > 0
      : overlap(active.left, active.right, box.left, box.right) > 0;
    const score = Math.abs(along) + perpendicular * (aligned ? 0.5 : 2.5);

    if (score < bestScore) {
      bestScore = score;
      best = candidate.item;
    }
  }

  // If nothing is strictly in that direction, wrap to the farthest element
  // along the opposite axis so arrow keys never feel dead at an edge.
  if (best === null) {
    let fallback: T | null = null;
    let fallbackScore = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
      const box = candidate.box;
      const point = center(box);
      if (
        box.left === active.left &&
        box.top === active.top &&
        box.width === active.width &&
        box.height === active.height
      ) {
        continue;
      }
      const perpendicular = horizontal
        ? Math.abs(point.y - origin.y)
        : Math.abs(point.x - origin.x);
      const along = Math.abs(
        horizontal ? point.x - origin.x : point.y - origin.y,
      );
      const score = perpendicular * 2.5 + along * 0.1;
      if (score < fallbackScore) {
        fallbackScore = score;
        fallback = candidate.item;
      }
    }
    return fallback;
  }

  return best;
};
