import { describe, expect, it } from 'vitest';

import { mergePersistedLayout, type LayoutState } from './layoutStore';

const noop = () => undefined;

const current = (): LayoutState => ({
  leftSidebar: { isCollapsed: false, width: 200 },
  rightSidebar: { isCollapsed: false, width: 240 },
  toggleLeftSidebar: noop,
  toggleRightSidebar: noop,
  setLeftSidebarWidth: noop,
  setRightSidebarWidth: noop,
});

describe('layoutStore persisted state', () => {
  it('keeps current state for non-object persisted values', () => {
    const base = current();
    expect(mergePersistedLayout(null, base)).toBe(base);
    expect(mergePersistedLayout('broken', base)).toBe(base);
    expect(mergePersistedLayout([], base)).toBe(base);
  });

  it('keeps defaults for missing or malformed sidebar fields', () => {
    const base = current();
    const merged = mergePersistedLayout(
      {
        leftSidebar: null,
        rightSidebar: { isCollapsed: 'yes', width: Number.NaN },
      },
      base,
    );
    expect(merged.leftSidebar).toEqual(base.leftSidebar);
    expect(merged.rightSidebar).toEqual(base.rightSidebar);
    expect(merged.toggleLeftSidebar).toBe(base.toggleLeftSidebar);
  });

  it('applies valid persisted widths and collapses', () => {
    const merged = mergePersistedLayout(
      {
        leftSidebar: { isCollapsed: true, width: 320 },
        rightSidebar: { isCollapsed: false, width: 10_000 },
      },
      current(),
    );
    expect(merged.leftSidebar).toEqual({ isCollapsed: true, width: 320 });
    expect(merged.rightSidebar).toEqual({ isCollapsed: false, width: 600 });
  });
});
