import type { SVGProps } from 'react';

/**
 * Custom Kerala private-bus inline SVG icon & scene set (Direction 1: Chalo Livery).
 * Each SVG stays compact (< 2 KB) with semantic color tokens.
 */
export function BusLiveryEmblem(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 40 40" width="36" height="36" fill="none" aria-hidden="true" {...props}>
      <rect width="40" height="40" rx="10" fill="var(--color-primary)" />
      <rect x="0" y="29" width="40" height="4" fill="var(--color-accent)" />
      <rect x="7" y="8" width="26" height="19" rx="4" fill="#FFFFFF" />
      <rect x="10" y="11" width="20" height="8" rx="1.5" fill="var(--color-ink-board)" />
      <rect x="13" y="12.5" width="14" height="2" rx="1" fill="var(--color-accent)" />
      <circle cx="13" cy="23" r="2.2" fill="var(--color-ink-board)" />
      <circle cx="27" cy="23" r="2.2" fill="var(--color-ink-board)" />
      <rect x="10" y="27" width="4" height="2.5" rx="1" fill="#FFFFFF" />
      <rect x="26" y="27" width="4" height="2.5" rx="1" fill="#FFFFFF" />
    </svg>
  );
}

export function RoadBusLoader({
  label = 'Checking buses along the route...',
  compact = false,
}: {
  label?: string;
  compact?: boolean;
}) {
  return (
    <div className={`ui-road-loader ${compact ? 'ui-road-loader--compact' : ''}`} role="status">
      <div className="ui-road-track" aria-hidden="true">
        <div className="ui-road-dashes" />
        <svg
          className="ui-road-bus"
          viewBox="0 0 56 28"
          width="52"
          height="26"
          fill="none"
          aria-hidden="true"
        >
          <rect x="2" y="4" width="48" height="18" rx="4" fill="var(--color-primary)" />
          <rect x="2" y="15" width="48" height="3" fill="var(--color-accent)" />
          <rect x="6" y="7" width="9" height="6" rx="1.2" fill="#E0F2FE" />
          <rect x="17" y="7" width="10" height="6" rx="1.2" fill="#E0F2FE" />
          <rect x="29" y="7" width="10" height="6" rx="1.2" fill="#E0F2FE" />
          <path d="M41 7h6.5a1.5 1.5 0 0 1 1.5 1.5V13h-8V7z" fill="#E0F2FE" />
          <circle cx="13" cy="23" r="3.5" fill="var(--color-ink-board)" />
          <circle cx="13" cy="23" r="1.4" fill="#FFFFFF" />
          <circle cx="39" cy="23" r="3.5" fill="var(--color-ink-board)" />
          <circle cx="39" cy="23" r="1.4" fill="#FFFFFF" />
        </svg>
      </div>
      {label && <div className="ui-road-loader-label">{label}</div>}
    </div>
  );
}

export function EmptyStopScene() {
  return (
    <svg viewBox="0 0 120 76" width="112" height="72" fill="none" aria-hidden="true">
      <line
        x1="12"
        y1="66"
        x2="108"
        y2="66"
        stroke="var(--color-border-strong)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <rect
        x="26"
        y="20"
        width="52"
        height="46"
        rx="2"
        fill="var(--color-surface)"
        stroke="var(--color-border-strong)"
        strokeWidth="2"
      />
      <rect x="22" y="16" width="60" height="6" rx="3" fill="var(--color-primary)" />
      <rect x="22" y="22" width="60" height="3" fill="var(--color-accent)" />
      <rect x="34" y="42" width="36" height="6" rx="2" fill="var(--color-surface-subtle)" />
      <line
        x1="94"
        y1="22"
        x2="94"
        y2="66"
        stroke="var(--color-ink-board)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle
        cx="94"
        cy="20"
        r="9"
        fill="var(--color-accent)"
        stroke="var(--color-ink-board)"
        strokeWidth="2"
      />
      <rect x="90" y="16" width="8" height="7" rx="1.5" fill="var(--color-ink-board)" />
    </svg>
  );
}

export function ErrorBreakdownScene() {
  return (
    <svg viewBox="0 0 100 68" width="92" height="62" fill="none" aria-hidden="true">
      <line
        x1="8"
        y1="58"
        x2="92"
        y2="58"
        stroke="var(--color-border-strong)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M28 58L38 22h8l10 36H28z"
        fill="var(--color-warning-bg)"
        stroke="var(--color-danger)"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <line x1="34" y1="40" x2="50" y2="40" stroke="var(--color-danger)" strokeWidth="3" />
      <circle
        cx="72"
        cy="36"
        r="13"
        fill="var(--color-danger-bg)"
        stroke="var(--color-danger)"
        strokeWidth="2"
      />
      <line
        x1="72"
        y1="29"
        x2="72"
        y2="37"
        stroke="var(--color-danger)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <circle cx="72" cy="42" r="1.5" fill="var(--color-danger)" />
    </svg>
  );
}

export function ConductorStampSvg({ label = 'CONFIRMED' }: { label?: string }) {
  return (
    <svg
      className="ui-ticket-stamp-svg"
      viewBox="0 0 104 104"
      width="88"
      height="88"
      fill="none"
      aria-hidden="true"
    >
      <circle
        cx="52"
        cy="52"
        r="46"
        stroke="var(--color-primary)"
        strokeWidth="3"
        strokeDasharray="6 3"
        fill="var(--color-primary-soft)"
        fillOpacity="0.45"
      />
      <circle cx="52" cy="52" r="37" stroke="var(--color-primary)" strokeWidth="1.5" />
      <path
        className="ui-ticket-stamp-check"
        d="M36 52l10 10 22-22"
        stroke="var(--color-primary)"
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text
        x="52"
        y="76"
        textAnchor="middle"
        fill="var(--color-primary)"
        fontSize="8.5"
        fontWeight="800"
        letterSpacing="1"
      >
        {label.toUpperCase()}
      </text>
    </svg>
  );
}
