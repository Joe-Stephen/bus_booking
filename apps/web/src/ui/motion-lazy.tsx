import { LazyMotion, domAnimation, m } from 'motion/react';
import type { ReactNode } from 'react';
import { MOTION_EASE } from './motion';

/**
 * Lazy-loaded Motion sheet surface (0 KB impact on initial passenger entry bundle).
 * Supports drag-to-dismiss touch gestures with spring physics.
 */
export default function MotionBottomSheetPanel({
  title,
  ariaLabel,
  reducedMotion,
  onClose,
  children,
}: {
  title: string;
  ariaLabel?: string;
  reducedMotion: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <LazyMotion features={domAnimation} strict>
      <m.div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel ?? title}
        className="ui-sheet"
        initial={reducedMotion ? { opacity: 0 } : { y: 40, opacity: 0 }}
        animate={reducedMotion ? { opacity: 1 } : { y: 0, opacity: 1 }}
        exit={reducedMotion ? { opacity: 0 } : { y: 40, opacity: 0 }}
        transition={{
          duration: reducedMotion ? 0 : 0.24,
          ease: [...MOTION_EASE.out],
        }}
        drag={reducedMotion ? false : 'y'}
        dragConstraints={{ top: 0, bottom: 260 }}
        dragElastic={{ top: 0, bottom: 0.35 }}
        onDragEnd={(_event, info) => {
          if (info.offset.y > 90 || info.velocity.y > 420) {
            onClose();
          }
        }}
      >
        {children}
      </m.div>
    </LazyMotion>
  );
}

