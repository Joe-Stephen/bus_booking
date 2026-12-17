import { useEffect, useRef, useState } from 'react';

export const MOTION_DUR = {
  instant: 0.1,
  fast: 0.16,
  base: 0.24,
  slow: 0.4,
  ticket: 0.95,
} as const;

export const MOTION_EASE = {
  out: [0.16, 1, 0.3, 1] as const,
  in: [0.7, 0, 0.84, 0] as const,
  standard: [0.2, 0, 0, 1] as const,
  spring: [0.34, 1.56, 0.64, 1] as const,
} as const;

const LITE_MODE_KEY = 'busbook_motion_lite_v1';

export function detectWeakDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  if (nav.connection?.saveData) return true;
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 2) return true;
  if (typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 2) {
    return true;
  }
  return false;
}

export function isReducedOrLiteMotion(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const forced = window.localStorage.getItem(LITE_MODE_KEY);
    if (forced === '1') return true;
    if (forced === '0') {
      return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    }
    const query = new URLSearchParams(window.location.search).get('lite');
    if (query === '1') return true;
  } catch {
    // Ignore storage access errors
  }
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true;
  return detectWeakDevice();
}

export function syncDocumentMotionMode(): boolean {
  const lite = isReducedOrLiteMotion();
  if (typeof document !== 'undefined') {
    document.documentElement.dataset['motion'] = lite ? 'lite' : 'full';
  }
  return lite;
}

export function setForcedMotionLite(forced: boolean | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (forced === null) {
      window.localStorage.removeItem(LITE_MODE_KEY);
    } else {
      window.localStorage.setItem(LITE_MODE_KEY, forced ? '1' : '0');
    }
  } catch {
    // Ignore storage errors
  }
  syncDocumentMotionMode();
  window.dispatchEvent(new Event('busbook:motion-change'));
}

export function useMotionMode(): { reducedMotion: boolean; forcedLite: boolean | null } {
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => syncDocumentMotionMode());
  const [forcedLite, setForcedLite] = useState<boolean | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const v = window.localStorage.getItem(LITE_MODE_KEY);
      return v === '1' ? true : v === '0' ? false : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const update = () => {
      setReducedMotion(syncDocumentMotionMode());
      try {
        const v = window.localStorage.getItem(LITE_MODE_KEY);
        setForcedLite(v === '1' ? true : v === '0' ? false : null);
      } catch {
        setForcedLite(null);
      }
    };
    const mql = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    mql?.addEventListener?.('change', update);
    window.addEventListener('busbook:motion-change', update);
    return () => {
      mql?.removeEventListener?.('change', update);
      window.removeEventListener('busbook:motion-change', update);
    };
  }, []);

  return { reducedMotion, forcedLite };
}

export function triggerHaptic(pattern: number | number[] = [14, 24, 18]): void {
  if (typeof navigator === 'undefined' || isReducedOrLiteMotion()) return;
  if ('vibrate' in navigator && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore blocked vibration calls
    }
  }
}

export function startViewTransition(run: () => void): void {
  if (typeof document === 'undefined' || isReducedOrLiteMotion()) {
    run();
    return;
  }
  const docWithVt = document as Document & {
    startViewTransition?: (cb: () => void) => { finished: Promise<void> };
  };
  if (typeof docWithVt.startViewTransition === 'function') {
    docWithVt.startViewTransition(run);
    return;
  }
  run();
}

export function AnimatedNumber({
  value,
  formatter = (n) => String(Math.round(n)),
  durationMs = 360,
}: {
  value: number;
  formatter?: (n: number) => string;
  durationMs?: number;
}) {
  const { reducedMotion } = useMotionMode();
  const [display, setDisplay] = useState(value);
  const displayRef = useRef(value);

  useEffect(() => {
    if (reducedMotion || typeof window === 'undefined') {
      displayRef.current = value;
      setDisplay(value);
      return undefined;
    }
    const startVal = displayRef.current;
    if (startVal === value) return undefined;

    const startTime = performance.now();
    let rafId = 0;

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - (1 - t) ** 3;
      const nextVal = startVal + (value - startVal) * eased;
      displayRef.current = nextVal;
      setDisplay(nextVal);
      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        displayRef.current = value;
        setDisplay(value);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [value, reducedMotion, durationMs]);

  return <span className="ui-tabular">{formatter(display)}</span>;
}
