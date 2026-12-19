import { describe, expect, it } from "vitest";
import { formatWindow, localHourLabel, localHourOrder } from "../shared/windows.ts";

const utc = { locale: "en-US", timeZone: "UTC" };
const ist = { locale: "en-US", timeZone: "Europe/Istanbul" };

describe("formatWindow", () => {
  it("prints weekday and 3-hour window in the given zone", () => {
    expect(formatWindow({ weekday: 2, hour: 3, weekdayReady: true, hourReady: true }, utc)).toBe("Tue · 03:00–06:00");
    expect(formatWindow({ weekday: 2, hour: 3, weekdayReady: true, hourReady: true }, ist)).toBe("Tue · 06:00–09:00");
  });
  it("moves the weekday with the hour across midnight", () => {
    expect(formatWindow({ weekday: 0, hour: 22, weekdayReady: true, hourReady: true }, ist)).toBe("Mon · 01:00–04:00");
  });
  it("drops the half that is still learning", () => {
    expect(formatWindow({ weekday: 2, hour: 3, weekdayReady: true, hourReady: false }, utc)).toBe("Tue");
    expect(formatWindow({ weekday: null, hour: 3, weekdayReady: false, hourReady: true }, utc)).toBe("03:00–06:00");
    expect(formatWindow({ weekday: null, hour: null, weekdayReady: false, hourReady: false }, utc)).toBe("Learning");
  });
  it("labels one hour", () => {
    expect(localHourLabel(22, ist)).toBe("01:00");
  });
});

describe("localHourOrder", () => {
  it("lists UTC hours starting at local midnight", () => {
    expect(localHourOrder(ist).slice(0, 4)).toEqual([21, 22, 23, 0]);
    expect(localHourOrder(utc)[0]).toBe(0);
    expect(localHourOrder(ist)).toHaveLength(24);
  });
  it("keeps a weekday-only label when hours are ready but sparse", () => {
    expect(formatWindow({ weekday: 2, hour: null, weekdayReady: true, hourReady: true }, utc)).toBe("Tue");
  });
});
