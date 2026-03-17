import { describe, it, expect } from "vitest";
import {
  formatTime,
  formatDate,
  formatDateTime,
  formatDuration,
  getDayRange,
  getWeekRange,
} from "./time";

// Fixed timestamp: Monday, March 17, 2025 14:30:00 UTC = 1742222600
// In America/New_York (EDT, UTC-4): 10:30 AM
// In America/Los_Angeles (PDT, UTC-7): 7:30 AM
// In Asia/Tokyo (JST, UTC+9): 11:30 PM
const EPOCH = 1742221800;

describe("formatTime", () => {
  it("formats time in US Eastern", () => {
    const result = formatTime(EPOCH, "America/New_York");
    expect(result).toBe("10:30 AM");
  });

  it("formats time in US Pacific", () => {
    const result = formatTime(EPOCH, "America/Los_Angeles");
    expect(result).toBe("7:30 AM");
  });

  it("formats time in Asia/Tokyo", () => {
    const result = formatTime(EPOCH, "Asia/Tokyo");
    expect(result).toBe("11:30 PM");
  });

  it("formats midnight correctly", () => {
    // 2025-03-17 00:00:00 UTC
    const midnight = 1742169600;
    const result = formatTime(midnight, "UTC");
    expect(result).toBe("12:00 AM");
  });

  it("formats noon correctly", () => {
    // 2025-03-17 12:00:00 UTC
    const noon = 1742212800;
    const result = formatTime(noon, "UTC");
    expect(result).toBe("12:00 PM");
  });
});

describe("formatDate", () => {
  it("formats date in UTC", () => {
    const result = formatDate(EPOCH, "UTC");
    expect(result).toBe("Mon, Mar 17");
  });

  it("formats date in Asia/Tokyo (next day due to timezone)", () => {
    // 14:30 UTC on Mar 17 = 23:30 JST on Mar 17, still same day
    const result = formatDate(EPOCH, "Asia/Tokyo");
    expect(result).toBe("Mon, Mar 17");
  });

  it("handles date rollover in far-ahead timezone", () => {
    // 2025-03-17 23:00:00 UTC = Mar 18 in Tokyo
    const lateUtc = 1742253600;
    const result = formatDate(lateUtc, "Asia/Tokyo");
    expect(result).toBe("Tue, Mar 18");
  });
});

describe("formatDateTime", () => {
  it("formats date and time together", () => {
    const result = formatDateTime(EPOCH, "UTC");
    expect(result).toBe("Mon, Mar 17 2:30 PM");
  });

  it("formats in Eastern timezone", () => {
    const result = formatDateTime(EPOCH, "America/New_York");
    expect(result).toBe("Mon, Mar 17 10:30 AM");
  });
});

describe("formatDuration", () => {
  it("formats zero seconds as 0m", () => {
    expect(formatDuration(0)).toBe("0m");
  });

  it("formats seconds less than a minute as 0m", () => {
    expect(formatDuration(30)).toBe("0m");
  });

  it("formats exactly one minute", () => {
    expect(formatDuration(60)).toBe("1m");
  });

  it("formats minutes only", () => {
    expect(formatDuration(2700)).toBe("45m");
  });

  it("formats exactly one hour", () => {
    expect(formatDuration(3600)).toBe("1h 0m");
  });

  it("formats hours and minutes", () => {
    expect(formatDuration(5400)).toBe("1h 30m");
  });

  it("formats large durations", () => {
    expect(formatDuration(36000)).toBe("10h 0m");
  });

  it("formats hours with leftover minutes", () => {
    expect(formatDuration(7380)).toBe("2h 3m");
  });
});

describe("getDayRange", () => {
  it("returns start and end of day in UTC", () => {
    const { start, end } = getDayRange(EPOCH, "UTC");
    // 2025-03-17 00:00:00 UTC
    expect(start).toBe(1742169600);
    // 2025-03-18 00:00:00 UTC
    expect(end).toBe(1742256000);
  });

  it("returns correct day range in Eastern timezone", () => {
    const { start, end } = getDayRange(EPOCH, "America/New_York");
    // 2025-03-17 00:00:00 EDT (UTC-4) = 2025-03-17 04:00:00 UTC
    expect(start).toBe(1742184000);
    // 2025-03-18 00:00:00 EDT (UTC-4) = 2025-03-18 04:00:00 UTC
    expect(end).toBe(1742270400);
  });

  it("returns correct day range in Asia/Tokyo", () => {
    const { start, end } = getDayRange(EPOCH, "Asia/Tokyo");
    // 2025-03-17 00:00:00 JST (UTC+9) = 2025-03-16 15:00:00 UTC
    expect(start).toBe(1742137200);
    // 2025-03-18 00:00:00 JST (UTC+9) = 2025-03-17 15:00:00 UTC
    expect(end).toBe(1742223600);
  });

  it("day range spans exactly 86400 seconds", () => {
    const { start, end } = getDayRange(EPOCH, "UTC");
    expect(end - start).toBe(86400);
  });
});

describe("getWeekRange", () => {
  it("returns Monday-to-Sunday range in UTC", () => {
    // EPOCH is Monday March 17, 2025
    const { start, end } = getWeekRange(EPOCH, "UTC");
    // Monday 2025-03-17 00:00:00 UTC
    expect(start).toBe(1742169600);
    // Monday 2025-03-24 00:00:00 UTC (end of Sunday)
    expect(end).toBe(1742774400);
  });

  it("returns correct week range when timestamp is mid-week", () => {
    // Wednesday March 19, 2025 12:00:00 UTC
    const wednesday = 1742385600;
    const { start, end } = getWeekRange(wednesday, "UTC");
    // Monday 2025-03-17 00:00:00 UTC
    expect(start).toBe(1742169600);
    // Monday 2025-03-24 00:00:00 UTC
    expect(end).toBe(1742774400);
  });

  it("returns correct week range on Sunday", () => {
    // Sunday March 23, 2025 12:00:00 UTC
    const sunday = 1742731200;
    const { start, end } = getWeekRange(sunday, "UTC");
    // Monday 2025-03-17 00:00:00 UTC
    expect(start).toBe(1742169600);
    // Monday 2025-03-24 00:00:00 UTC
    expect(end).toBe(1742774400);
  });

  it("week range spans exactly 7 days", () => {
    const { start, end } = getWeekRange(EPOCH, "UTC");
    expect(end - start).toBe(7 * 86400);
  });

  it("returns correct week range in Eastern timezone", () => {
    const { start, end } = getWeekRange(EPOCH, "America/New_York");
    // Monday 2025-03-17 00:00:00 EDT (UTC-4) = 04:00 UTC
    expect(start).toBe(1742184000);
    // Monday 2025-03-24 00:00:00 EDT (UTC-4) = 04:00 UTC
    expect(end).toBe(1742788800);
  });
});
