export const demoDurationMs = 30 * 60 * 1000;
export const demoHostTimeZone = "Asia/Dubai";

export type TimeRange = { start: number; end: number };
type WeeklyWindow = { day: 0 | 1 | 2 | 3 | 4 | 5 | 6; startMinute: number; endMinute: number };

const weekday = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 } as const;
const hostClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: demoHostTimeZone, weekday: "short", hourCycle: "h23", hour: "2-digit", minute: "2-digit",
});

export function offerDemoSlots(
  range: TimeRange, busy: readonly TimeRange[], workingHours: readonly WeeklyWindow[], now: number,
) {
  if (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end <= range.start ||
      range.end - range.start > 14 * 24 * 60 * 60 * 1000 || !Number.isFinite(now) ||
      workingHours.some(window => !Number.isInteger(window.day) || window.day < 0 || window.day > 6 ||
        !Number.isInteger(window.startMinute) || !Number.isInteger(window.endMinute) ||
        window.startMinute < 0 || window.endMinute > 1440 || window.startMinute >= window.endMinute) ||
      busy.some(event => !Number.isFinite(event.start) || !Number.isFinite(event.end) || event.start >= event.end)) {
    throw new Error("Invalid demonstration schedule");
  }
  const slots: TimeRange[] = [];
  const first = Math.ceil(Math.max(range.start, now + 1) / demoDurationMs) * demoDurationMs;
  for (let start = first; start + demoDurationMs <= range.end && slots.length < 3; start += demoDurationMs) {
    const end = start + demoDurationMs;
    const parts = Object.fromEntries(hostClock.formatToParts(start).map(part => [part.type, part.value]));
    const minute = Number(parts.hour) * 60 + Number(parts.minute);
    if (!workingHours.some(window => window.day === weekday[parts.weekday as keyof typeof weekday] &&
        window.startMinute <= minute && minute + 30 <= window.endMinute)) continue;
    if (busy.some(event => start < event.end && event.start < end)) continue;
    slots.push({ start, end });
  }
  return slots;
}

export function demoSlotLabel(start: number, timeZone: string, language: "en" | "ar") {
  return new Intl.DateTimeFormat(language === "ar" ? "ar-SA" : "en-GB", {
    calendar: "gregory", timeZone, weekday: "long", year: "numeric", month: "long",
    day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset",
  }).format(start);
}
