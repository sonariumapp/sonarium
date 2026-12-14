import { describe, expect, it } from 'vitest';

import { pickSpatialTarget, type Box } from './spatialNav';

const box = (left: number, top: number, width = 100, height = 40): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  width,
  height,
});

const candidates = [
  { item: 'a', box: box(0, 0) },
  { item: 'b', box: box(120, 0) },
  { item: 'c', box: box(240, 0) },
  { item: 'd', box: box(0, 60) },
  { item: 'e', box: box(120, 60) },
];

const pick = (
  from: string | null,
  direction: 'up' | 'down' | 'left' | 'right',
) =>
  pickSpatialTarget(
    from ? candidates.find((c) => c.item === from)!.box : null,
    candidates,
    direction,
  );

describe('pickSpatialTarget', () => {
  it('moves left and right along a card row', () => {
    expect(pick('a', 'right')).toBe('b');
    expect(pick('b', 'right')).toBe('c');
    expect(pick('c', 'left')).toBe('b');
  });

  it('moves down to the aligned card below', () => {
    expect(pick('b', 'down')).toBe('e');
    expect(pick('e', 'up')).toBe('b');
  });

  it('returns the first item when nothing is focused', () => {
    expect(pick(null, 'down')).toBe('a');
  });

  it('returns null with no candidates', () => {
    expect(pickSpatialTarget(box(0, 0), [], 'down')).toBeNull();
  });
});
