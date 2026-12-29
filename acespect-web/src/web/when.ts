/** "18 Dec 2026, 12:00 pm": the date and time in the office's time zone, whoever is looking. */
export const whenInMelbourne = (iso: string): string =>
  new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Melbourne", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
