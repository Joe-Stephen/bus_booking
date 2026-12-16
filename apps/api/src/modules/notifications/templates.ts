import { formatPaiseToInr } from '@bus-booking/shared';

export type NotificationTemplateKey =
  | 'booking_confirmed'
  | 'payment_failed'
  | 'refund_processed'
  | 'trip_cancelled'
  | 'trip_reminder'
  | 'trip_started'
  | 'trip_ended'
  | 'bus_approaching';

export interface RenderedMessage {
  title: string;
  body: string;
  smsBody?: string;
}

type TemplateRenderer = (vars: Record<string, unknown>) => RenderedMessage;

const EN_TEMPLATES: Record<NotificationTemplateKey, TemplateRenderer> = {
  booking_confirmed: (v) => {
    const code = String(v.ticketCode ?? '');
    const route = String(v.routeName ?? 'your bus');
    const dep = String(v.departsAtIst ?? v.serviceDate ?? '');
    const seats = Number(v.seatsCount ?? 1);
    const amount = formatPaiseToInr(Number(v.amountPaise ?? 0));
    const url = String(v.ticketPath ?? '');
    return {
      title: `Ticket Confirmed (${code})`,
      body: `${seats} seat(s) booked on ${route} for ${dep}. Paid ${amount}.`,
      smsBody: `Booking confirmed! Code ${code}, ${route} (${dep}), ${seats} seat(s), Paid ${amount}. Ticket: ${url}`,
    };
  },
  payment_failed: (v) => {
    const route = String(v.routeName ?? 'your bus');
    return {
      title: 'Payment Failed — Seats Released',
      body: `Your payment for ${route} did not complete. Your held seats were released; please try booking again.`,
    };
  },
  refund_processed: (v) => {
    const amount = formatPaiseToInr(Number(v.refundPaise ?? 0));
    const code = String(v.ticketCode ?? '');
    return {
      title: `Refund Processed (${amount})`,
      body: `A refund of ${amount} for ticket ${code} has been processed back to your original payment method.`,
    };
  },
  trip_cancelled: (v) => {
    const route = String(v.routeName ?? 'your trip');
    const dep = String(v.serviceDate ?? '');
    const reason = String(v.reason ?? 'Operational reason');
    return {
      title: 'Trip Cancelled — 100% Refund Initiated',
      body: `${route} on ${dep} was cancelled by the operator (${reason}). Full refund has been initiated.`,
    };
  },
  trip_reminder: (v) => {
    const route = String(v.routeName ?? 'your bus');
    const dep = String(v.departsAtIst ?? '');
    const stop = String(v.boardingStopName ?? 'your boarding stop');
    const code = String(v.ticketCode ?? '');
    return {
      title: `Bus Departs Soon (${code})`,
      body: `Reminder: ${route} departs from ${stop} around ${dep}. Show code ${code} to the conductor.`,
    };
  },
  trip_started: (v) => {
    const route = String(v.routeName ?? 'Your bus');
    return {
      title: 'Trip Started — Live Tracking Active',
      body: `${route} has started its journey. Open your ticket link to track live location.`,
    };
  },
  trip_ended: (v) => {
    const route = String(v.routeName ?? 'Your bus');
    return {
      title: 'Trip Completed',
      body: `${route} has arrived at its destination. Thank you for travelling with us.`,
    };
  },
  bus_approaching: (v) => {
    const stop = String(v.boardingStopName ?? 'your stop');
    const etaMinutes = Number(v.etaMinutes ?? 10);
    return {
      title: `Bus Approaching ${stop}`,
      body: `Your bus is about ${etaMinutes} min away from ${stop}. Please be ready at the stop.`,
    };
  },
};

const TEMPLATE_CATALOG: Record<
  string,
  Partial<Record<NotificationTemplateKey, TemplateRenderer>>
> = {
  en: EN_TEMPLATES,
  // Future locales (ml, hi) drop in here without changing callers; falls back to 'en'
  ml: {},
  hi: {},
};

export function renderNotificationTemplate(
  templateKey: string,
  locale: string,
  vars: Record<string, unknown>,
): RenderedMessage {
  const key = templateKey as NotificationTemplateKey;
  const localized = TEMPLATE_CATALOG[locale]?.[key];
  const fallback = EN_TEMPLATES[key];
  if (localized) return localized(vars);
  if (fallback) return fallback(vars);
  return {
    title: 'Bus Booking Update',
    body: String(vars.message ?? 'You have a new trip update.'),
  };
}

export function formatUtcAsIstDisplay(date: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}
