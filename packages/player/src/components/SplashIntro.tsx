import { FC, useEffect, useState } from 'react';

import { isAndroidRuntime } from '../utils/runtime';

/**
 * Short, local-only launch mark. The native splash already covers the
 * pre-WebView frame with the same background; this carries the sonar pulse
 * through until the first route is painted. No network, no asset fetch beyond
 * the bundled SVG.
 */
export const SplashIntro: FC = () => {
  const [visible, setVisible] = useState(true);
  const enabled = isAndroidRuntime();

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const root = document.documentElement;
    const perfOrPowerSave =
      root.dataset.performance === 'true' ||
      root.getAttribute('data-power-save') === 'true';
    if (perfOrPowerSave) {
      setVisible(false);
      return;
    }
    const reduce = window.matchMedia?.(
      '(prefers-reduced-motion: reduce)',
    )?.matches;
    const timer = window.setTimeout(
      () => setVisible(false),
      reduce ? 350 : 900,
    );
    return () => window.clearTimeout(timer);
  }, [enabled]);

  if (!enabled || !visible) {
    return null;
  }

  return (
    <div
      data-testid="splash-intro"
      aria-hidden="true"
      className="bg-background pointer-events-none fixed inset-0 z-[9999] flex items-center justify-center"
    >
      <div className="relative flex size-[clamp(9rem,36vw,15rem)] items-center justify-center">
        <span className="sonarium-sonar absolute size-[clamp(5.5rem,22vw,9rem)] rounded-full border-2 border-white/20" />
        <span className="sonarium-sonar sonarium-sonar-delay absolute size-[clamp(5.5rem,22vw,9rem)] rounded-full border-2 border-white/10" />
        <img
          src="/sonarium-logo.svg"
          alt=""
          width={96}
          height={96}
          className="relative size-[clamp(5rem,20vw,8rem)] drop-shadow-[0_10px_30px_rgba(0,0,0,0.45)]"
        />
      </div>
    </div>
  );
};
