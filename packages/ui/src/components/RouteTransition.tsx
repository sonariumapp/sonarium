import {
  Outlet,
  RouterContextProvider,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { forwardRef, useRef } from 'react';

const SLIDE_DISTANCE = 16;

const slideVariants = {
  enter: {
    x: SLIDE_DISTANCE,
    opacity: 0,
  },
  center: {
    x: 0,
    opacity: 1,
  },
  exit: {
    x: -SLIDE_DISTANCE,
    opacity: 0,
  },
  // No blur filter here: animating a full-screen blur on every route change is
  // per-frame GPU work that Android WebView renders as jank and battery drain,
  // and slide+fade already carries the transition.
};

const createFrozenStore = <TValue,>(value: TValue) => ({
  get: () => value,
  subscribe: () => ({ unsubscribe: () => {} }),
});

type RouterInstance = ReturnType<typeof useRouter>;

const createFrozenRouter = (
  router: RouterInstance,
  snapshot: RouterInstance['state'],
): RouterInstance => {
  const byRoute = new Map<string, ReturnType<typeof createFrozenStore>>(
    snapshot.matches.map((match) => [match.routeId, createFrozenStore(match)]),
  );

  const stores = Object.create(router.stores) as typeof router.stores;
  Object.defineProperties(stores, {
    ids: {
      value: createFrozenStore(snapshot.matches.map((match) => match.routeId)),
    },
    getMatchStore: {
      value: (routeId: string) =>
        byRoute.get(routeId) ?? createFrozenStore(undefined),
    },
    location: { value: createFrozenStore(snapshot.location) },
    __store: { value: createFrozenStore(snapshot) },
  });

  const frozenRouter = Object.create(router) as RouterInstance;
  Object.defineProperty(frozenRouter, 'stores', { value: stores });
  return frozenRouter;
};

const AnimatedOutlet = forwardRef<HTMLDivElement>((_props, ref) => {
  const router = useRouter();
  const isPresent = useIsPresent();
  const frozenState = useRef(router.state);
  const frozenRouter = useRef(router);

  if (isPresent) {
    frozenState.current = router.state;
    frozenRouter.current = router;
  } else if (frozenRouter.current === router) {
    frozenRouter.current = createFrozenRouter(router, frozenState.current);
  }

  return (
    <motion.div
      ref={ref}
      className="absolute inset-0 h-full w-full"
      variants={slideVariants}
      initial="enter"
      animate="center"
      exit="exit"
      transition={{
        duration: 0.16,
        ease: [0.25, 0.1, 0.25, 1],
      }}
    >
      <RouterContextProvider router={frozenRouter.current}>
        <Outlet />
      </RouterContextProvider>
    </motion.div>
  );
});

export const RouteTransition = () => {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  return (
    <div className="relative h-full w-full overflow-hidden">
      <AnimatePresence mode="popLayout" initial={false}>
        <AnimatedOutlet key={pathname} />
      </AnimatePresence>
    </div>
  );
};
