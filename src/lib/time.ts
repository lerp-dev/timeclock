/**
 * Format epoch seconds as "H:MM AM/PM" in the given timezone.
 */
export function formatTime(epochSeconds: number, timezone: string): string {
  const date = new Date(epochSeconds * 1000);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

/**
 * Format epoch seconds as "Mon, Mar 17" in the given timezone.
 */
export function formatDate(epochSeconds: number, timezone: string): string {
  const date = new Date(epochSeconds * 1000);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
}

/**
 * Format epoch seconds as "Mon, Mar 17 2:30 PM" in the given timezone.
 */
export function formatDateTime(
  epochSeconds: number,
  timezone: string,
): string {
  const date = new Date(epochSeconds * 1000);
  const datePart = formatDate(epochSeconds, timezone);
  const timePart = formatTime(epochSeconds, timezone);
  return `${datePart} ${timePart}`;
}

/**
 * Format a duration in seconds as "Xh Ym".
 * Less than a minute shows "0m". Exactly 1 hour shows "1h 0m".
 */
export function formatDuration(seconds: number): string {
  const totalMinutes = Math.floor(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours === 0) {
    return `${minutes}m`;
  }
  return `${hours}h ${minutes}m`;
}

/**
 * Get the start (inclusive) and end (exclusive) epoch seconds for the day
 * containing the given timestamp in the given timezone.
 */
export function getDayRange(
  epochSeconds: number,
  timezone: string,
): { start: number; end: number } {
  const date = new Date(epochSeconds * 1000);

  // Get the date components in the target timezone
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const year = parseInt(parts.find((p) => p.type === "year")!.value);
  const month = parseInt(parts.find((p) => p.type === "month")!.value);
  const day = parseInt(parts.find((p) => p.type === "day")!.value);

  // Compute the start of this day in the target timezone
  const startOfDay = epochToTimezoneStart(year, month, day, timezone);
  const endOfDay = epochToTimezoneStart(
    ...nextDay(year, month, day),
    timezone,
  );

  return { start: startOfDay, end: endOfDay };
}

/**
 * Get the Monday-to-Sunday week range for the given timestamp in the given timezone.
 * Start is Monday 00:00:00, end is next Monday 00:00:00.
 */
export function getWeekRange(
  epochSeconds: number,
  timezone: string,
): { start: number; end: number } {
  const date = new Date(epochSeconds * 1000);

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(date);

  const year = parseInt(parts.find((p) => p.type === "year")!.value);
  const month = parseInt(parts.find((p) => p.type === "month")!.value);
  const day = parseInt(parts.find((p) => p.type === "day")!.value);
  const weekday = parts.find((p) => p.type === "weekday")!.value;

  // Map weekday to days since Monday (Mon=0, Tue=1, ..., Sun=6)
  const dayMap: Record<string, number> = {
    Mon: 0,
    Tue: 1,
    Wed: 2,
    Thu: 3,
    Fri: 4,
    Sat: 5,
    Sun: 6,
  };
  const daysSinceMonday = dayMap[weekday];

  // Calculate Monday's date by subtracting days
  const mondayDate = new Date(Date.UTC(year, month - 1, day - daysSinceMonday));
  const mondayYear = mondayDate.getUTCFullYear();
  const mondayMonth = mondayDate.getUTCMonth() + 1;
  const mondayDay = mondayDate.getUTCDate();

  const start = epochToTimezoneStart(
    mondayYear,
    mondayMonth,
    mondayDay,
    timezone,
  );

  // Next Monday = 7 days later
  const nextMondayDate = new Date(
    Date.UTC(year, month - 1, day - daysSinceMonday + 7),
  );
  const end = epochToTimezoneStart(
    nextMondayDate.getUTCFullYear(),
    nextMondayDate.getUTCMonth() + 1,
    nextMondayDate.getUTCDate(),
    timezone,
  );

  return { start, end };
}

/**
 * Given a date (year, month 1-12, day) and timezone, return the epoch seconds
 * for midnight of that date in that timezone.
 */
function epochToTimezoneStart(
  year: number,
  month: number,
  day: number,
  timezone: string,
): number {
  // Create a date at noon UTC for the given date (noon to avoid DST edge issues)
  const approx = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));

  // Find the UTC offset for this timezone at this approximate time
  // by comparing the local date/time parts to UTC
  const localParts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(approx);

  const localHour = parseInt(
    localParts.find((p) => p.type === "hour")!.value,
  );
  const localMinute = parseInt(
    localParts.find((p) => p.type === "minute")!.value,
  );

  // UTC is noon (12:00). The local time tells us the offset.
  // offset = localTime - utcTime (in minutes)
  const offsetMinutes = (localHour - 12) * 60 + localMinute;

  // Midnight local = midnight UTC - offset
  const midnightUtc = Date.UTC(year, month - 1, day, 0, 0, 0);
  return (midnightUtc - offsetMinutes * 60 * 1000) / 1000;
}

function nextDay(
  year: number,
  month: number,
  day: number,
): [number, number, number] {
  const d = new Date(Date.UTC(year, month - 1, day + 1));
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
}
