import { APP_TIMEZONE } from '@bus-booking/shared';
import { enMessages, type MessageKey } from './messages';

export type SupportedLocale = 'en';

const dictionaries: Record<SupportedLocale, Record<MessageKey, string>> = {
  en: enMessages,
};

let activeLocale: SupportedLocale = 'en';

export function setLocale(locale: SupportedLocale): void {
  activeLocale = locale;
}

export function getLocale(): SupportedLocale {
  return activeLocale;
}

export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const dict = dictionaries[activeLocale] ?? enMessages;
  const template = dict[key] ?? enMessages[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_m, name: string) =>
    params[name] !== undefined ? String(params[name]) : `{${name}}`,
  );
}

const inrWholeFormatter = new Intl.NumberFormat('en-IN', {
  maximumFractionDigits: 0,
});

const inrPaiseFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatInrIndian(paise: number): string {
  const absPaise = Math.abs(Math.round(paise));
  const prefix = paise < 0 ? '-₹' : '₹';
  if (absPaise % 100 === 0) {
    return `${prefix}${inrWholeFormatter.format(absPaise / 100)}`;
  }
  return `${prefix}${inrPaiseFormatter.format(absPaise / 100)}`;
}

export function formatTime12h(isoOrDate: string | Date): string {
  const date = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: APP_TIMEZONE,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(date)
    .replace(/\b(am|pm)\b/i, (m) => m.toUpperCase());
}

export function formatDateShort(dateStrOrIso: string | Date): string {
  const date =
    typeof dateStrOrIso === 'string'
      ? /^\d{4}-\d{2}-\d{2}$/.test(dateStrOrIso)
        ? new Date(`${dateStrOrIso}T00:00:00+05:30`)
        : new Date(dateStrOrIso)
      : dateStrOrIso;
  if (Number.isNaN(date.getTime())) return String(dateStrOrIso);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: APP_TIMEZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(date);
}

export function formatRelativeAge(tsMs: number, nowMs: number = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - tsMs) / 1000));
  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec} s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs} h ago`;
}

export function plainBookingStatus(status: string): string {
  const key = `enum.booking.${status}` as MessageKey;
  return key in enMessages ? t(key) : status.replace(/_/g, ' ');
}

export function plainTripStatus(status: string): string {
  const key = `enum.trip.${status}` as MessageKey;
  return key in enMessages ? t(key) : status.replace(/_/g, ' ');
}
