import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { FC, ReactNode, useEffect, useState } from 'react';

import { applyArtworkUrlFilter, cn } from '../../utils';

type ImageRevealProps = {
  src?: string;
  alt?: string;
  enabled?: boolean;
  className?: string;
  imgClassName?: string;
  placeholder?: ReactNode;
  loading?: 'eager' | 'lazy';
  decoding?: 'sync' | 'async' | 'auto';
  transitionDuration?: number;
  ease?: [number, number, number, number];
  onLoad?: () => void;
  onError?: () => void;
};

const isAndroidWebView = () =>
  typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

const readPerformanceOrPowerSave = () =>
  typeof document !== 'undefined' &&
  (document.documentElement.dataset.performance === 'true' ||
    document.documentElement.getAttribute('data-power-save') === 'true');

const usePerformanceOrPowerSave = (): boolean => {
  const [enabled, setEnabled] = useState(readPerformanceOrPowerSave);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const root = document.documentElement;
    const sync = () => setEnabled(readPerformanceOrPowerSave());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-performance', 'data-power-save'],
    });
    return () => observer.disconnect();
  }, []);

  return enabled;
};

export const ImageReveal: FC<ImageRevealProps> = ({
  src,
  alt,
  enabled = true,
  className,
  imgClassName,
  placeholder,
  loading = 'lazy',
  decoding = 'async',
  transitionDuration = 0.6,
  ease = [0.22, 1, 0.36, 1],
  onLoad,
  onError,
}) => {
  const prefersReduced = useReducedMotion();
  const perfOrPowerSave = usePerformanceOrPowerSave();
  // Motion image reveals force per-image compositor work; on Android WebView
  // this is a visible scroll perf cost. Keep the plain image path there.
  // Also skip when performance/power-save mode is on to avoid compositor churn.
  const animationsDisabled =
    !enabled || !!prefersReduced || isAndroidWebView() || perfOrPowerSave;

  const visibleSrc = applyArtworkUrlFilter(src);

  const [loaded, setLoaded] = useState(false);
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    setLoaded(false);
    setErrored(false);
  }, [visibleSrc]);

  const showImage = Boolean(visibleSrc) && !errored;

  const handleLoad = () => {
    setLoaded(true);
    onLoad?.();
  };

  const handleError = () => {
    setErrored(true);
    onError?.();
  };

  return (
    <div className={cn('relative overflow-hidden', className)}>
      {showImage &&
        (animationsDisabled ? (
          <img
            src={visibleSrc}
            alt={alt}
            className={cn('h-full w-full object-cover', imgClassName)}
            onLoad={handleLoad}
            onError={handleError}
            loading={loading}
            decoding={decoding}
          />
        ) : (
          <motion.img
            key={visibleSrc}
            src={visibleSrc}
            alt={alt}
            className={cn('h-full w-full object-cover', imgClassName)}
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{
              opacity: loaded ? 1 : 0,
              scale: loaded ? 1 : 0.98,
            }}
            // No blur filter here: blur-in on every image re-rasterizes many
            // layers at once in grids; opacity+scale keeps the reveal feel
            // without the per-image GPU cost on Android WebView.
            transition={{ duration: transitionDuration, ease }}
            onLoad={handleLoad}
            onError={handleError}
            loading={loading}
            decoding={decoding}
          />
        ))}

      {!showImage && placeholder && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          {placeholder}
        </div>
      )}

      {visibleSrc &&
        !loaded &&
        !errored &&
        placeholder &&
        (animationsDisabled ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            {placeholder}
          </div>
        ) : (
          <AnimatePresence initial>
            <motion.div
              key="image-reveal-placeholder"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
              initial={{ opacity: 0.5 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25 }}
            >
              {placeholder}
            </motion.div>
          </AnimatePresence>
        ))}
    </div>
  );
};
