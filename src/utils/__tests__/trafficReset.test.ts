import { describe, expect, it } from "vitest";
import { getTrafficResetDisplay, normalizeTrafficResetDays } from "@/utils/trafficReset";

const local = (year: number, month: number, day: number, hour = 12) =>
  new Date(year, month - 1, day, hour).getTime();

describe("monthly traffic reset from expiry day", () => {
  it("uses the expiry day independently of expiry month and billing cycle", () => {
    expect(getTrafficResetDisplay(local(2026, 11, 30), local(2026, 9, 9))).toEqual({
      day: 30,
      date: "2026-09-30",
      source: "expiry",
      label: "21天后重置",
      title: "流量重置日：2026-09-30 · 默认按到期日，每月30日重置（不足该日取月末）",
    });
  });

  it("keeps today visible through the entire reset day", () => {
    expect(getTrafficResetDisplay(local(2026, 11, 15), local(2026, 9, 15, 23))?.label).toBe("今日重置");
    expect(getTrafficResetDisplay(local(2026, 11, 15), local(2026, 9, 16, 0))?.label).toBe("29天后重置");
  });

  it("clamps to month end and restores the original day in the next month", () => {
    const expiry = local(2026, 12, 31);
    expect(getTrafficResetDisplay(expiry, local(2026, 2, 27))?.label).toBe("1天后重置");
    expect(getTrafficResetDisplay(expiry, local(2026, 2, 28))?.label).toBe("今日重置");
    expect(getTrafficResetDisplay(expiry, local(2026, 3, 1))?.title).toContain("2026-03-31");
    expect(getTrafficResetDisplay(expiry, local(2028, 2, 28))?.label).toBe("1天后重置");
  });

  it("rolls December into the following year", () => {
    expect(getTrafficResetDisplay(local(2026, 11, 5), local(2026, 12, 31))?.title).toContain("2027-01-05");
  });

  it("accepts ISO dates and Unix timestamps using the existing date parser", () => {
    const expiry = local(2026, 11, 30);
    const now = local(2026, 9, 9);
    const expected = getTrafficResetDisplay(expiry, now);
    expect(getTrafficResetDisplay(new Date(expiry).toISOString(), now)).toEqual(expected);
    expect(getTrafficResetDisplay(String(expiry / 1000), now)).toEqual(expected);
  });

  it("counts calendar days across daylight saving boundaries", () => {
    expect(getTrafficResetDisplay(local(2026, 11, 10), local(2026, 3, 7, 23))?.label).toBe("3天后重置");
  });

  it("hides missing, invalid and long-term sentinel dates", () => {
    const now = local(2026, 9, 9);
    for (const value of [null, undefined, "", "invalid", "0001-01-01T00:00:00Z", 0, -1, "9999-12-31T00:00:00Z"]) {
      expect(getTrafficResetDisplay(value, now)).toBeNull();
    }
    expect(getTrafficResetDisplay(local(2026, 11, 30), NaN)).toBeNull();
  });

  it("prioritizes theme overrides, including nodes without an expiry", () => {
    const now = local(2026, 9, 9);
    for (const expiry of [local(2026, 11, 30), null, "invalid", "9999-12-31T00:00:00Z"]) {
      expect(getTrafficResetDisplay(expiry, now, 15)).toEqual({
        day: 15,
        date: "2026-09-15",
        source: "custom",
        label: "6天后重置",
        title: "流量重置日：2026-09-15 · 自定义，每月15日重置（不足该日取月末）",
      });
    }
    expect(getTrafficResetDisplay(null, NaN, 15)).toBeNull();
  });

  it("falls back to expiry when an override is removed or invalid", () => {
    const expiry = local(2026, 11, 30);
    const now = local(2026, 9, 9);
    for (const day of [undefined, 0, -1, 32, 1.5, NaN, Infinity]) {
      expect(getTrafficResetDisplay(expiry, now, day)).toEqual(getTrafficResetDisplay(expiry, now));
    }
  });

  it("preserves custom days across short months, leap years and year boundaries", () => {
    expect(getTrafficResetDisplay(null, local(2026, 2, 28, 23), 31)).toMatchObject({
      day: 31, date: "2026-02-28", label: "今日重置",
    });
    expect(getTrafficResetDisplay(null, local(2026, 3, 1), 31)?.date).toBe("2026-03-31");
    expect(getTrafficResetDisplay(null, local(2028, 2, 28), 31)?.label).toBe("1天后重置");
    expect(getTrafficResetDisplay(null, local(2026, 12, 31), 1)?.date).toBe("2027-01-01");
  });

  it("prefers backend reset config over expiry while allowing theme override to win", () => {
    const expiry = local(2027, 6, 2, 0);
    const now = local(2026, 12, 27, 11);
    const backendAt = new Date(local(2027, 1, 22, 0)).toISOString();
    expect(
      getTrafficResetDisplay(expiry, now, undefined, {
        day: 22,
        time: "00:00:00",
        timezone: "Asia/Shanghai",
        at: backendAt,
      }),
    ).toEqual({
      day: 22,
      date: "2027-01-22",
      source: "backend",
      label: "26天后重置",
      title: "流量重置日：2027-01-22 · 自动读取节点配置，每月22日 00:00:00 (Asia/Shanghai) 重置（不足该日取月末）",
    });

    expect(
      getTrafficResetDisplay(expiry, now, 10, {
        day: 22,
        time: "00:00:00",
        timezone: "Asia/Shanghai",
        at: backendAt,
      }),
    ).toMatchObject({
      day: 10,
      date: "2027-01-10",
      source: "custom",
      label: "14天后重置",
    });
  });

  it("handles backend day-only, timestamp-only, past timestamp, and zero day fallbacks", () => {
    const now = local(2026, 12, 27);
    expect(getTrafficResetDisplay(null, now, undefined, { day: 14 })).toMatchObject({
      day: 14,
      date: "2027-01-14",
      source: "backend",
      label: "18天后重置",
      title: "流量重置日：2027-01-14 · 自动读取节点配置，每月14日重置（不足该日取月末）",
    });
    expect(
      getTrafficResetDisplay(null, now, undefined, {
        day: 22,
        time: "00:00:00",
        timezone: "Asia/Shanghai",
        at: "2026-12-22T00:00:00+08:00",
      }),
    ).toMatchObject({
      day: 22,
      date: "2027-01-22",
      source: "backend",
      label: "26天后重置",
    });
    expect(
      getTrafficResetDisplay(null, now, undefined, {
        at: new Date(local(2027, 1, 14, 12)).toISOString(),
      }),
    ).toMatchObject({
      day: 14,
      date: "2027-01-14",
      source: "backend",
      label: "18天后重置",
    });
    expect(
      getTrafficResetDisplay(local(2026, 12, 29), now, undefined, {
        day: 0,
        time: "00:00:00",
        timezone: "Asia/Shanghai",
      }),
    ).toMatchObject({
      day: 29,
      date: "2026-12-29",
      source: "expiry",
      label: "2天后重置",
    });
  });

  it("handles backend reset_at already rolled to next month on reset day", () => {
    const now = local(2027, 1, 22, 8);
    expect(
      getTrafficResetDisplay(null, now, undefined, {
        day: 22,
        time: "00:00:00",
        timezone: "Asia/Shanghai",
        at: new Date(local(2027, 2, 22, 0)).toISOString(),
      }),
    ).toMatchObject({
      day: 22,
      date: "2027-02-22",
      source: "backend",
      label: "31天后重置",
    });
  });
});

describe("normalizeTrafficResetDays", () => {
  it("accepts only integer days and keeps stable UUID ordering without mutating input", () => {
    const input = { z: 31, a: 1, blank: "", string: "15", zero: 0, negative: -1, fraction: 1.5, big: 32, inf: Infinity, nan: NaN, bool: true, " ": 15 };
    expect(normalizeTrafficResetDays(input)).toEqual({ a: 1, z: 31 });
    expect(Object.keys(normalizeTrafficResetDays(input))).toEqual(["a", "z"]);
    expect(input.string).toBe("15");
  });

  it("trims surrounding whitespace on UUID keys before sorting and deduplicating", () => {
    expect(normalizeTrafficResetDays({ " node-b ": 10, "node-a": 5 })).toEqual({
      "node-a": 5,
      "node-b": 10,
    });
  });

  it("treats absent or malformed settings as no overrides", () => {
    for (const value of [undefined, null, "15", 15, [1, 15], true]) {
      expect(normalizeTrafficResetDays(value)).toEqual({});
    }
  });
});
