const IST_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Returns the YYYY-MM-DD calendar date in Asia/Kolkata for a UTC Date.
 */
export function toIstDateString(date: Date): string {
  return IST_FORMATTER.format(date);
}

/**
 * Adds `days` calendar days to an ISO YYYY-MM-DD date string.
 */
export function addDaysToDateString(dateStr: string, days: number): string {
  const base = new Date(`${dateStr}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

/**
 * Returns the day of week (0 = Sunday .. 6 = Saturday) for an IST calendar date string.
 */
export function getIstDayOfWeek(serviceDate: string): number {
  return new Date(`${serviceDate}T12:00:00+05:30`).getUTCDay();
}

/**
 * Converts an Asia/Kolkata service date (YYYY-MM-DD) and local time (HH:MM) to a UTC Date.
 */
export function istDateAndTimeToUtc(serviceDate: string, departureTimeHHMM: string): Date {
  const match = /^(\d{4}-\d{2}-\d{2})$/.test(serviceDate);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.test(departureTimeHHMM);
  if (!match || !timeMatch) {
    throw new Error(`Invalid IST date/time: "${serviceDate}" "${departureTimeHHMM}"`);
  }
  return new Date(`${serviceDate}T${departureTimeHHMM}:00+05:30`);
}
