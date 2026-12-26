import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface LayoutState {
  leftSidebar: {
    isCollapsed: boolean;
    width: number;
  };
  rightSidebar: {
    isCollapsed: boolean;
    width: number;
  };
  toggleLeftSidebar: () => void;
  toggleRightSidebar: () => void;
  setLeftSidebarWidth: (width: number) => void;
  setRightSidebarWidth: (width: number) => void;
}

const isMobileViewport = () =>
  typeof window !== 'undefined' &&
  (window.innerWidth < 768 ||
    (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)));

const DEFAULT_LEFT_WIDTH = 200;
const DEFAULT_RIGHT_WIDTH = 240;
const MIN_SIDEBAR_WIDTH = 120;
const MAX_SIDEBAR_WIDTH = 600;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const sanitizeWidth = (value: unknown, fallback: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, value));
};

export const mergePersistedLayout = (
  persisted: unknown,
  current: LayoutState,
): LayoutState => {
  if (!isRecord(persisted)) {
    return current;
  }
  const left = isRecord(persisted.leftSidebar)
    ? persisted.leftSidebar
    : undefined;
  const right = isRecord(persisted.rightSidebar)
    ? persisted.rightSidebar
    : undefined;
  return {
    ...current,
    leftSidebar: {
      isCollapsed:
        typeof left?.isCollapsed === 'boolean'
          ? left.isCollapsed
          : current.leftSidebar.isCollapsed,
      width: sanitizeWidth(left?.width, current.leftSidebar.width),
    },
    rightSidebar: {
      isCollapsed:
        typeof right?.isCollapsed === 'boolean'
          ? right.isCollapsed
          : current.rightSidebar.isCollapsed,
      width: sanitizeWidth(right?.width, current.rightSidebar.width),
    },
  };
};

export const useLayoutStore = create<LayoutState>()(
  persist(
    (set) => ({
      leftSidebar: {
        isCollapsed: isMobileViewport(),
        width: DEFAULT_LEFT_WIDTH,
      },
      rightSidebar: {
        isCollapsed: isMobileViewport(),
        width: DEFAULT_RIGHT_WIDTH,
      },
      toggleLeftSidebar: () =>
        set((state) => {
          const nextCollapsed = !state.leftSidebar.isCollapsed;
          return {
            leftSidebar: {
              ...state.leftSidebar,
              isCollapsed: nextCollapsed,
            },
            rightSidebar:
              !nextCollapsed && isMobileViewport()
                ? { ...state.rightSidebar, isCollapsed: true }
                : state.rightSidebar,
          };
        }),
      toggleRightSidebar: () =>
        set((state) => {
          const nextCollapsed = !state.rightSidebar.isCollapsed;
          return {
            rightSidebar: {
              ...state.rightSidebar,
              isCollapsed: nextCollapsed,
            },
            leftSidebar:
              !nextCollapsed && isMobileViewport()
                ? { ...state.leftSidebar, isCollapsed: true }
                : state.leftSidebar,
          };
        }),
      setLeftSidebarWidth: (width: number) =>
        set((state) => ({
          leftSidebar: {
            ...state.leftSidebar,
            width: sanitizeWidth(width, state.leftSidebar.width),
          },
        })),
      setRightSidebarWidth: (width: number) =>
        set((state) => ({
          rightSidebar: {
            ...state.rightSidebar,
            width: sanitizeWidth(width, state.rightSidebar.width),
          },
        })),
    }),
    {
      name: 'nuclear-layout-store',
      merge: mergePersistedLayout,
    },
  ),
);
