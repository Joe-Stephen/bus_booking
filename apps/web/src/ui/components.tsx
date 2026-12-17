import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Minus,
  Plus,
  Radio,
  RefreshCw,
  WifiOff,
  X,
} from 'lucide-react';
import {
  Suspense,
  lazy,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { APP_TIMEZONE } from '@bus-booking/shared';
import { formatDateShort, formatInrIndian, t } from '../i18n';
import {
  ConductorStampSvg,
  EmptyStopScene,
  ErrorBreakdownScene,
  RoadBusLoader,
} from './illustrations';
import { triggerHaptic, useMotionMode } from './motion';

const LazyBottomSheetPanel = lazy(() => import('./motion-lazy'));

export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger';

export function TopProgressBar({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div className="ui-top-progress" role="progressbar" aria-label="Loading page">
      <div className="ui-top-progress-bar" />
    </div>
  );
}

export function Button({
  variant = 'primary',
  loading = false,
  sunlight = false,
  fullWidth = false,
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  loading?: boolean;
  sunlight?: boolean;
  fullWidth?: boolean;
}) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`ui-btn ui-btn--${variant} ${sunlight ? 'ui-btn--sunlight' : ''} ${fullWidth ? 'ui-btn--full' : ''} ${className}`.trim()}
      {...rest}
    >
      {loading && <span className="ui-btn-spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`ui-icon-btn ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Card({
  subtle = false,
  className = '',
  children,
}: {
  subtle?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`ui-card ${subtle ? 'ui-card--subtle' : ''} ${className}`.trim()}>
      {children}
    </div>
  );
}

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'live';

export function Badge({
  tone = 'neutral',
  icon,
  className = '',
  children,
}: {
  tone?: Tone;
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const defaultIcon =
    tone === 'live' ? (
      <span className="ui-live-dot" aria-hidden="true" />
    ) : tone === 'success' ? (
      <CheckCircle2 size={14} aria-hidden="true" />
    ) : tone === 'warning' ? (
      <AlertTriangle size={14} aria-hidden="true" />
    ) : tone === 'danger' ? (
      <AlertCircle size={14} aria-hidden="true" />
    ) : tone === 'info' ? (
      <Info size={14} aria-hidden="true" />
    ) : null;

  return (
    <span className={`ui-badge ui-badge--${tone} ${className}`.trim()}>
      {icon ?? defaultIcon}
      <span>{children}</span>
    </span>
  );
}

export function StatusChip({ status, label }: { status: string; label?: string }) {
  const normalized = status.toLowerCase();
  const tone: Tone =
    normalized === 'in_progress'
      ? 'live'
      : normalized === 'confirmed' ||
          normalized === 'paid' ||
          normalized === 'active' ||
          normalized === 'completed' ||
          normalized === 'processed'
        ? 'success'
        : normalized === 'pending_payment' ||
            normalized === 'pending' ||
            normalized === 'draft' ||
            normalized === 'approved' ||
            normalized === 'partially_cancelled'
          ? 'warning'
          : normalized === 'cancelled' ||
              normalized === 'failed' ||
              normalized === 'expired' ||
              normalized === 'suspended'
            ? 'danger'
            : 'info';

  return (
    <Badge
      tone={tone}
      icon={normalized === 'in_progress' ? <Radio size={13} aria-hidden="true" /> : undefined}
    >
      {label ?? status.replace(/_/g, ' ')}
    </Badge>
  );
}

export function LiveSeatPill({ seatsAvailable, label }: { seatsAvailable: number; label: string }) {
  const prevRef = useRef(seatsAvailable);
  const [pulseKey, setPulseKey] = useState(0);

  useEffect(() => {
    if (prevRef.current !== seatsAvailable) {
      prevRef.current = seatsAvailable;
      setPulseKey((k) => k + 1);
    }
  }, [seatsAvailable]);

  const tone: Tone = seatsAvailable === 0 ? 'danger' : seatsAvailable <= 5 ? 'warning' : 'success';

  return (
    <Badge tone={tone} className={pulseKey > 0 ? 'ui-seat-pulse-once' : ''}>
      <span key={pulseKey} className={pulseKey > 0 ? 'ui-seat-tick' : ''} aria-live="polite">
        {label}
      </span>
    </Badge>
  );
}

export function TextField({
  label,
  helperText,
  error,
  id: providedId,
  className = '',
  ...inputProps
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  helperText?: string;
  error?: string | null;
}) {
  const autoId = useId();
  const inputId = providedId ?? autoId;
  const helperId = `${inputId}-help`;
  const errorId = `${inputId}-err`;
  const describedBy =
    [error ? errorId : null, helperText ? helperId : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className="ui-field">
      <label className="ui-label" htmlFor={inputId}>
        {label}
      </label>
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={`ui-input ${error ? 'ui-input--error' : ''} ${className}`.trim()}
        {...inputProps}
      />
      {helperText && (
        <span id={helperId} className="ui-helper">
          {helperText}
        </span>
      )}
      {error && (
        <span id={errorId} className="ui-error-text" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function SelectField({
  label,
  helperText,
  error,
  id: providedId,
  children,
  className = '',
  ...selectProps
}: SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  helperText?: string;
  error?: string | null;
  children: ReactNode;
}) {
  const autoId = useId();
  const selectId = providedId ?? autoId;
  const errorId = `${selectId}-err`;

  return (
    <div className="ui-field">
      <label className="ui-label" htmlFor={selectId}>
        {label}
      </label>
      <select
        id={selectId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={`ui-select ${error ? 'ui-input--error' : ''} ${className}`.trim()}
        {...selectProps}
      >
        {children}
      </select>
      {helperText && <span className="ui-helper">{helperText}</span>}
      {error && (
        <span id={errorId} className="ui-error-text" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function normalizeIndianPhoneDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('91') && digits.length > 10) {
    return digits.slice(-10);
  }
  return digits.slice(0, 10);
}

export function toE164IndianPhone(digitsOrPhone: string): string {
  const clean = normalizeIndianPhoneDigits(digitsOrPhone);
  return clean.length === 10 ? `+91${clean}` : digitsOrPhone.trim();
}

export function PhoneField({
  label,
  value,
  onChangeDigits,
  helperText,
  error,
  required = true,
}: {
  label: string;
  value: string;
  onChangeDigits: (digits10: string) => void;
  helperText?: string;
  error?: string | null;
  required?: boolean;
}) {
  const id = useId();
  const errId = `${id}-err`;
  const displayVal = normalizeIndianPhoneDigits(value);

  return (
    <div className="ui-field">
      <label className="ui-label" htmlFor={id}>
        {label}
      </label>
      <div className="ui-phone-wrap">
        <span className="ui-phone-prefix" aria-hidden="true">
          +91
        </span>
        <input
          id={id}
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          maxLength={10}
          required={required}
          placeholder="9876543210"
          value={displayVal}
          onChange={(e) => onChangeDigits(normalizeIndianPhoneDigits(e.target.value))}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errId : undefined}
          className={`ui-input ui-phone-input ${error ? 'ui-input--error' : ''}`.trim()}
        />
      </div>
      {helperText && <span className="ui-helper">{helperText}</span>}
      {error && (
        <span id={errId} className="ui-error-text" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function OTPInput({
  label = 'Enter 6-digit OTP',
  value,
  onChange,
  error,
}: {
  label?: string;
  value: string;
  onChange: (code: string) => void;
  error?: string | null;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const clean = value.replace(/\D/g, '').slice(0, 6);
  const digits = Array.from({ length: 6 }, (_, i) => clean[i] ?? '');

  function setDigit(idx: number, raw: string) {
    const pasted = raw.replace(/\D/g, '');
    if (pasted.length > 1) {
      const merged = (clean.slice(0, idx) + pasted).slice(0, 6);
      onChange(merged);
      const nextFocus = Math.min(5, merged.length);
      refs.current[nextFocus]?.focus();
      return;
    }
    const char = pasted.slice(-1);
    const arr = [...digits];
    arr[idx] = char;
    onChange(arr.join(''));
    if (char && idx < 5) {
      refs.current[idx + 1]?.focus();
    }
  }

  function handleKeyDown(idx: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace' && !digits[idx] && idx > 0) {
      refs.current[idx - 1]?.focus();
    }
  }

  return (
    <div className="ui-field">
      <span className="ui-label">{label}</span>
      <div className="ui-otp-row" role="group" aria-label={label}>
        {digits.map((d, idx) => (
          <input
            key={idx}
            ref={(el) => {
              refs.current[idx] = el;
            }}
            type="text"
            inputMode="numeric"
            autoComplete={idx === 0 ? 'one-time-code' : 'off'}
            maxLength={6}
            aria-label={`OTP digit ${idx + 1}`}
            value={d}
            onChange={(e) => setDigit(idx, e.target.value)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
            className={`ui-otp-box ${error ? 'ui-input--error' : ''}`.trim()}
          />
        ))}
      </div>
      {error && (
        <span className="ui-error-text" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

function getIstOffsetDateString(daysOffset: number): string {
  const now = new Date(Date.now() + daysOffset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function getUpcomingSaturdayIst(): string {
  for (let i = 0; i < 7; i += 1) {
    const candidate = new Date(Date.now() + i * 86_400_000);
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: APP_TIMEZONE,
      weekday: 'short',
    }).format(candidate);
    if (weekday === 'Sat') {
      return getIstOffsetDateString(i);
    }
  }
  return getIstOffsetDateString(2);
}

export function DatePicker({
  label,
  value,
  onChange,
  min,
}: {
  label: string;
  value: string;
  onChange: (dateStr: string) => void;
  min?: string;
}) {
  const id = useId();
  const today = getIstOffsetDateString(0);
  const tomorrow = getIstOffsetDateString(1);
  const weekend = getUpcomingSaturdayIst();

  return (
    <div className="ui-field">
      <label className="ui-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="date"
        min={min}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="ui-input"
      />
      <div className="ui-row-actions" style={{ marginTop: 'var(--space-1)' }}>
        <button
          type="button"
          className={`ui-chip ${value === today ? 'ui-chip--active' : ''}`}
          onClick={() => onChange(today)}
        >
          {t('common.today')}
        </button>
        <button
          type="button"
          className={`ui-chip ${value === tomorrow ? 'ui-chip--active' : ''}`}
          onClick={() => onChange(tomorrow)}
        >
          {t('common.tomorrow')}
        </button>
        <button
          type="button"
          className={`ui-chip ${value === weekend ? 'ui-chip--active' : ''}`}
          onClick={() => onChange(weekend)}
        >
          {t('common.weekend')} ({formatDateShort(weekend).split(',')[0]})
        </button>
      </div>
    </div>
  );
}

export function Stepper({
  label,
  value,
  min = 1,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max: number;
  onChange: (next: number) => void;
}) {
  const effectiveMax = Math.max(min, max);
  return (
    <div className="ui-field">
      <span className="ui-label">{label}</span>
      <div className="ui-stepper">
        <IconButton
          label={`Decrease ${label}`}
          disabled={value <= min}
          onClick={() => onChange(Math.max(min, value - 1))}
        >
          <Minus size={18} aria-hidden="true" />
        </IconButton>
        <span className="ui-stepper-val" aria-live="polite">
          {value}
        </span>
        <IconButton
          label={`Increase ${label}`}
          disabled={value >= effectiveMax}
          onClick={() => onChange(Math.min(effectiveMax, value + 1))}
        >
          <Plus size={18} aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  );
}

export function ToggleSwitch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="ui-switch-row">
      <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{label}</span>
      <input
        type="checkbox"
        className="ui-switch-input"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

export function Banner({
  tone = 'info',
  title,
  action,
  className = '',
  children,
}: {
  tone?: Exclude<Tone, 'neutral' | 'live'>;
  title?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const icon =
    tone === 'success' ? (
      <CheckCircle2 size={20} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
    ) : tone === 'warning' ? (
      <AlertTriangle size={20} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
    ) : tone === 'danger' ? (
      <AlertCircle size={20} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
    ) : (
      <Info size={20} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
    );

  return (
    <div
      className={`ui-banner ui-banner--${tone} ${className}`.trim()}
      role="status"
      aria-live="polite"
    >
      {icon}
      <div style={{ flex: 1, minWidth: 0 }}>
        {title && <div style={{ fontWeight: 700, marginBottom: '2px' }}>{title}</div>}
        <div>{children}</div>
      </div>
      {action && <div style={{ flexShrink: 0 }}>{action}</div>}
    </div>
  );
}

export function Toast({
  message,
  tone = 'success',
  autoDismissMs = 5000,
  onClose,
}: {
  message: string | null;
  tone?: Exclude<Tone, 'neutral' | 'live'>;
  autoDismissMs?: number;
  onClose?: () => void;
}) {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!message || !onClose || autoDismissMs <= 0 || paused) return undefined;
    const timer = window.setTimeout(onClose, autoDismissMs);
    return () => window.clearTimeout(timer);
  }, [message, onClose, autoDismissMs, paused]);

  if (!message) return null;
  return (
    <div
      className="ui-toast-enter"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <Banner
        tone={tone}
        action={
          onClose ? (
            <IconButton label={t('common.close')} onClick={onClose}>
              <X size={16} aria-hidden="true" />
            </IconButton>
          ) : undefined
        }
      >
        {message}
      </Banner>
    </div>
  );
}

export function OfflineBanner() {
  const [offline, setOffline] = useState(
    () => typeof navigator !== 'undefined' && navigator.onLine === false,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onOffline = () => setOffline(true);
    const onOnline = () => setOffline(false);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  if (!offline) return null;
  return (
    <div className="ui-banner ui-banner--warning" role="status" aria-live="polite">
      <WifiOff size={20} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
      <div>{t('status.offlineBanner')}</div>
    </div>
  );
}

export function Skeleton({
  variant = 'card',
}: {
  variant?: 'card' | 'line' | 'ticket' | 'trip-detail';
}) {
  if (variant === 'line') {
    return (
      <div
        className="ui-skeleton"
        style={{ height: '1.1rem', width: '75%', marginBottom: '0.5rem' }}
      />
    );
  }
  if (variant === 'ticket') {
    return (
      <Card>
        <div
          className="ui-skeleton"
          style={{ height: '1.75rem', width: '48%', marginBottom: 14 }}
        />
        <div className="ui-skeleton" style={{ height: '1.1rem', width: '85%', marginBottom: 10 }} />
        <div className="ui-skeleton" style={{ height: '1.1rem', width: '70%', marginBottom: 18 }} />
        <div className="ui-skeleton" style={{ height: '156px', width: '100%', marginBottom: 16 }} />
        <div className="ui-skeleton" style={{ height: '48px', width: '100%', marginBottom: 10 }} />
        <div className="ui-skeleton" style={{ height: '48px', width: '65%' }} />
      </Card>
    );
  }
  if (variant === 'trip-detail') {
    return (
      <>
        <Card>
          <div
            className="ui-skeleton"
            style={{ height: '48px', width: '140px', marginBottom: 14 }}
          />
          <div
            className="ui-skeleton"
            style={{ height: '1.6rem', width: '78%', marginBottom: 10 }}
          />
          <div className="ui-skeleton" style={{ height: '1rem', width: '55%', marginBottom: 16 }} />
          <div className="ui-skeleton" style={{ height: '120px', width: '100%' }} />
        </Card>
        <Card subtle>
          <div
            className="ui-skeleton"
            style={{ height: '1.2rem', width: '60%', marginBottom: 12 }}
          />
          <div className="ui-skeleton" style={{ height: '96px', width: '100%' }} />
        </Card>
        <Card>
          <div className="ui-skeleton" style={{ height: '48px', width: '70%', marginBottom: 14 }} />
          <div className="ui-skeleton" style={{ height: '240px', width: '100%' }} />
        </Card>
      </>
    );
  }
  return (
    <Card>
      <div className="ui-skeleton" style={{ height: '1.4rem', width: '60%', marginBottom: 10 }} />
      <div className="ui-skeleton" style={{ height: '1rem', width: '90%', marginBottom: 8 }} />
      <div className="ui-skeleton" style={{ height: '48px', width: '40%' }} />
    </Card>
  );
}

export function CountdownRing({
  remainingSeconds,
  totalSeconds = 300,
  label,
}: {
  remainingSeconds: number;
  totalSeconds?: number;
  label: string;
}) {
  const radius = 18;
  const circumference = 2 * Math.PI * radius;
  const ratio = Math.max(0, Math.min(1, remainingSeconds / Math.max(1, totalSeconds)));
  const dashOffset = circumference * (1 - ratio);
  const strokeColor =
    remainingSeconds <= 45
      ? 'var(--color-danger)'
      : remainingSeconds <= 120
        ? 'var(--color-accent)'
        : 'var(--color-primary)';

  return (
    <div className="ui-countdown-wrap">
      <svg
        className="ui-countdown-svg"
        width="44"
        height="44"
        viewBox="0 0 44 44"
        aria-hidden="true"
      >
        <circle
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          stroke="var(--color-border)"
          strokeWidth="4"
        />
        <circle
          className="ui-countdown-progress"
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
        />
      </svg>
      <div aria-live="polite" style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>
        {label}
      </div>
    </div>
  );
}

export function PaymentWaitingCard({
  holdSecondsRemaining,
  totalHoldSeconds = 300,
  step = 1,
  amountLabel,
  onPayClick,
  onSyncClick,
  busy = false,
}: {
  holdSecondsRemaining: number;
  totalHoldSeconds?: number;
  step?: 1 | 2 | 3;
  amountLabel: string;
  onPayClick?: () => void;
  onSyncClick: () => void;
  busy?: boolean;
}) {
  const m = Math.floor(Math.max(0, holdSecondsRemaining) / 60);
  const s = Math.max(0, holdSecondsRemaining) % 60;
  const formatted = `${m}:${String(s).padStart(2, '0')}`;

  return (
    <Card>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 'var(--space-3)',
          flexWrap: 'wrap',
          marginBottom: 'var(--space-3)',
        }}
      >
        <CountdownRing
          remainingSeconds={holdSecondsRemaining}
          totalSeconds={totalHoldSeconds}
          label={t('booking.holdTimerNotice', { time: formatted })}
        />
      </div>

      <RoadBusLoader compact label={t('booking.upiPrompt')} />

      <ol className="ui-pay-steps" aria-label="Payment progress">
        <li
          className={`ui-pay-step ${step >= 1 ? (step > 1 ? 'ui-pay-step--done' : 'ui-pay-step--active') : ''}`}
        >
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>1. Waiting for your UPI app</span>
        </li>
        <li
          className={`ui-pay-step ${step >= 2 ? (step > 2 ? 'ui-pay-step--done' : 'ui-pay-step--active') : ''}`}
        >
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>2. Confirming payment with Razorpay</span>
        </li>
        <li className={`ui-pay-step ${step >= 3 ? 'ui-pay-step--active' : ''}`}>
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>3. Issuing your conductor ticket</span>
        </li>
      </ol>

      <p
        className="ui-muted"
        style={{ marginTop: 'var(--space-3)', marginBottom: 'var(--space-3)' }}
      >
        {t('booking.paymentPendingNotice')}
      </p>

      <div className="ui-row-actions">
        {onPayClick && (
          <Button loading={busy} onClick={onPayClick}>
            {t('booking.payCta', { amount: amountLabel })}
          </Button>
        )}
        <Button variant="secondary" loading={busy} onClick={onSyncClick}>
          <RefreshCw size={16} aria-hidden="true" />
          <span>{t('booking.syncPayment')}</span>
        </Button>
      </div>
    </Card>
  );
}

/**
 * Signature Element (Direction 1: Chalo Livery):
 * Perforated two-part Kerala conductor ticket that slides out of a slot and gets stamped.
 */
export function PrintedTicketCard({
  header,
  stubCodeLabel,
  ticketCode,
  qrSvgMarkup,
  stubSubtitle = 'Show this QR or code when boarding.',
  stampLabel = 'CONFIRMED',
  animateIssue = false,
  footer,
}: {
  header: ReactNode;
  stubCodeLabel: string;
  ticketCode: string;
  qrSvgMarkup: string;
  stubSubtitle?: string;
  stampLabel?: string;
  animateIssue?: boolean;
  footer?: ReactNode;
}) {
  const { reducedMotion } = useMotionMode();
  const [skipped, setSkipped] = useState(false);
  const hapticDoneRef = useRef(false);

  const shouldAnimate = animateIssue && !reducedMotion && !skipped;

  useEffect(() => {
    if (shouldAnimate && !hapticDoneRef.current) {
      hapticDoneRef.current = true;
      const timer = window.setTimeout(() => {
        triggerHaptic([14, 24, 18]);
      }, 280);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [shouldAnimate]);

  return (
    <div
      className="ui-ticket-slot-wrap"
      onClick={() => {
        if (shouldAnimate) setSkipped(true);
      }}
    >
      <div className="ui-ticket-slot-rail" aria-hidden="true" />
      <article
        className={`ui-ticket-paper ${shouldAnimate ? 'ui-ticket-paper--printing' : ''}`.trim()}
      >
        <div className="ui-ticket-head">{header}</div>
        <div className="ui-ticket-seam" aria-hidden="true" />
        <div className="ui-ticket-stub">
          <div style={{ minWidth: 0, flex: '1 1 180px' }}>
            <div className="ui-muted">{stubCodeLabel}</div>
            <div className="ui-ticket-code ui-tabular">{ticketCode}</div>
            <div className="ui-muted" style={{ marginTop: 'var(--space-1)' }}>
              {stubSubtitle}
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-3)',
              flexWrap: 'wrap',
            }}
          >
            <div
              className={`ui-ticket-stamp-wrap ${shouldAnimate ? 'ui-ticket-stamp-wrap--animate' : ''}`.trim()}
            >
              <ConductorStampSvg label={stampLabel} />
            </div>
            <div className="ui-ticket-qr-box" dangerouslySetInnerHTML={{ __html: qrSvgMarkup }} />
          </div>
        </div>
        {footer && (
          <div
            style={{
              padding: 'var(--space-4)',
              borderTop: '1px solid var(--color-border)',
              background: 'var(--color-surface)',
            }}
          >
            {footer}
          </div>
        )}
      </article>
    </div>
  );
}

export function OccupancyBar({ booked, total }: { booked: number; total: number }) {
  const safeTotal = Math.max(1, total);
  const ratio = Math.max(0, Math.min(1, booked / safeTotal));
  const pct = Math.round(ratio * 100);
  // Show at least a crisp sliver when >= 1 seat is booked so 3% isn't invisible
  const visualScale = booked > 0 ? Math.max(0.06, ratio) : 0;

  return (
    <div>
      <div className="ui-tabular" style={{ fontSize: 'var(--text-xs)', marginBottom: 4 }}>
        {booked}/{total} booked ({pct}%)
      </div>
      <div className="ui-occ-track" aria-hidden="true">
        <div
          className="ui-occ-fill"
          style={{
            transform: `scaleX(${visualScale})`,
            background: pct >= 85 ? 'var(--color-accent)' : 'var(--color-primary)',
          }}
        />
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  compact = false,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <Card subtle>
      <div style={{ textAlign: 'center', padding: 'var(--space-4) var(--space-2)' }}>
        {!compact && (
          <div style={{ marginBottom: 'var(--space-2)' }}>
            <EmptyStopScene />
          </div>
        )}
        <h3 style={{ marginTop: 0, marginBottom: 'var(--space-2)' }}>{title}</h3>
        <p className="ui-muted" style={{ marginTop: 0, marginBottom: 'var(--space-3)' }}>
          {description}
        </p>
        {action}
      </div>
    </Card>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Banner
      tone="danger"
      title="Something went wrong"
      action={
        onRetry ? (
          <Button variant="secondary" onClick={onRetry}>
            <RefreshCw size={16} aria-hidden="true" />
            <span>{t('common.retry')}</span>
          </Button>
        ) : undefined
      }
    >
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' }}
      >
        <ErrorBreakdownScene />
        <span>{message}</span>
      </div>
    </Banner>
  );
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  label,
}: {
  items: Array<{ id: T; label: string; count?: number }>;
  value: T;
  onChange: (next: T) => void;
  label: string;
}) {
  return (
    <div className="ui-tabs" role="tablist" aria-label={label}>
      {items.map((item, idx) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={selected}
            className={`ui-chip ${selected ? 'ui-chip--active' : ''}`}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') {
                onChange(items[(idx + 1) % items.length]!.id);
              } else if (e.key === 'ArrowLeft') {
                onChange(items[(idx - 1 + items.length) % items.length]!.id);
              }
            }}
          >
            <span>{item.label}</span>
            {item.count !== undefined && <span className="ui-tabular">({item.count})</span>}
          </button>
        );
      })}
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const prevFocus = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();

    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      prevFocus?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="ui-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="ui-dialog"
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-2)',
            marginBottom: 'var(--space-3)',
          }}
        >
          <h3 id={titleId} style={{ margin: 0 }}>
            {title}
          </h3>
          <IconButton label={t('common.close')} onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </IconButton>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  danger = false,
  busy = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal open={open} title={title} onClose={onCancel}>
      <p style={{ marginTop: 0, marginBottom: 'var(--space-4)' }}>{description}</p>
      <div className="ui-row-actions" style={{ justifyContent: 'flex-end' }}>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          {t('common.cancel')}
        </Button>
        <Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export function BottomSheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { reducedMotion } = useMotionMode();

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const prevFocus = document.activeElement as HTMLElement | null;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      prevFocus?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  const content = (
    <>
      <div className="ui-sheet-handle" aria-hidden="true" />
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 'var(--space-3)',
        }}
      >
        <h3 style={{ margin: 0 }}>{title}</h3>
        <IconButton label={t('common.close')} onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </IconButton>
      </div>
      {children}
    </>
  );

  return (
    <div
      className="ui-backdrop ui-backdrop--sheet"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <Suspense
        fallback={
          <div role="dialog" aria-modal="true" aria-label={title} className="ui-sheet">
            {content}
          </div>
        }
      >
        <LazyBottomSheetPanel title={title} reducedMotion={reducedMotion} onClose={onClose}>
          {content}
        </LazyBottomSheetPanel>
      </Suspense>
    </div>
  );
}

export function ListItem({
  title,
  subtitle,
  trailing,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        gap: 'var(--space-3)',
        flexWrap: 'wrap',
        padding: 'var(--space-2) 0',
        borderBottom: '1px solid var(--color-border)',
      }}
    >
      <div style={{ minWidth: 0, flex: '1 1 180px' }}>
        <div style={{ fontWeight: 600 }}>{title}</div>
        {subtitle && <div className="ui-muted">{subtitle}</div>}
      </div>
      {trailing && <div>{trailing}</div>}
    </div>
  );
}

export function PriceBreakdown({
  unitFarePaise,
  seatsCount,
  totalPaise,
  feePaise = 0,
  feeLabel,
  defaultExpanded = false,
}: {
  unitFarePaise: number;
  seatsCount: number;
  totalPaise: number;
  feePaise?: number;
  feeLabel?: string;
  defaultExpanded?: boolean;
}) {
  const [open, setOpen] = useState(defaultExpanded);

  return (
    <div className="ui-card ui-card--subtle" style={{ padding: 'var(--space-3)' }}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        style={{
          width: '100%',
          minHeight: 'var(--touch-target)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          background: 'transparent',
          border: 0,
          padding: 0,
          fontWeight: 700,
          cursor: 'pointer',
        }}
      >
        <span>{t('booking.priceDetails')}</span>
        <span
          className="ui-tabular"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-1)' }}
        >
          <span>{formatInrIndian(totalPaise)}</span>
          {open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
        </span>
      </button>
      {open && (
        <div style={{ marginTop: 'var(--space-2)', fontSize: 'var(--text-sm)' }}>
          <ListItem
            title={`${formatInrIndian(unitFarePaise)} × ${seatsCount} seat(s)`}
            trailing={
              <span className="ui-tabular">{formatInrIndian(unitFarePaise * seatsCount)}</span>
            }
          />
          {feePaise > 0 && (
            <ListItem
              title={feeLabel ?? 'Gateway fee'}
              trailing={<span className="ui-tabular">{formatInrIndian(feePaise)}</span>}
            />
          )}
          <ListItem
            title={<strong>{t('booking.totalFare')}</strong>}
            trailing={<strong className="ui-tabular">{formatInrIndian(totalPaise)}</strong>}
          />
        </div>
      )}
    </div>
  );
}

export function Timeline({
  items,
}: {
  items: Array<{
    id: string;
    title: string;
    subtitle?: string;
    timeLabel?: string;
    highlighted?: boolean;
  }>;
}) {
  return (
    <ol className="ui-timeline">
      {items.map((item) => (
        <li key={item.id} className="ui-timeline-item">
          <span
            className={`ui-timeline-dot ${item.highlighted ? 'ui-timeline-dot--filled' : ''}`}
            aria-hidden="true"
          />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: item.highlighted ? 700 : 600 }}>{item.title}</div>
            {item.subtitle && <div className="ui-muted">{item.subtitle}</div>}
          </div>
          {item.timeLabel && <div className="ui-muted ui-tabular">{item.timeLabel}</div>}
        </li>
      ))}
    </ol>
  );
}

export function StickyActionBar({
  summaryTitle,
  summarySubtitle,
  action,
}: {
  summaryTitle: ReactNode;
  summarySubtitle?: ReactNode;
  action: ReactNode;
}) {
  return (
    <div className="ui-sticky-bar">
      <div className="ui-sticky-bar-inner">
        <div style={{ minWidth: 0 }}>
          <div className="ui-tabular" style={{ fontWeight: 700, fontSize: 'var(--text-lg)' }}>
            {summaryTitle}
          </div>
          {summarySubtitle && <div className="ui-muted">{summarySubtitle}</div>}
        </div>
        <div>{action}</div>
      </div>
    </div>
  );
}

export function ResponsiveTable<T>({
  rows,
  rowKey,
  columns,
  empty,
}: {
  rows: T[];
  rowKey: (row: T) => string;
  columns: Array<{ header: string; render: (row: T) => ReactNode }>;
  empty: ReactNode;
}) {
  if (rows.length === 0) return <>{empty}</>;

  return (
    <>
      <div className="ui-table-desktop-wrap">
        <table className="ui-table-desktop">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.header}>{c.header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((c) => (
                  <td key={c.header}>{c.render(row)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ui-table-cards">
        {rows.map((row) => (
          <Card key={rowKey(row)}>
            {columns.map((c) => (
              <ListItem
                key={c.header}
                title={<span className="ui-muted">{c.header}</span>}
                trailing={c.render(row)}
              />
            ))}
          </Card>
        ))}
      </div>
    </>
  );
}
