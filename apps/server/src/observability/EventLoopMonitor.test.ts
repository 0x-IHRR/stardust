import { assert, describe, it } from "@effect/vitest";

import * as EventLoopMonitor from "./EventLoopMonitor.ts";

const ms = (value: number) => value * 1e6;

// Node reports a stall of S as a gap of up to S + 1 s, the histogram resolution.
const stalled: EventLoopMonitor.EventLoopReadings = {
  delayMaxNs: ms(5_950),
  activeMs: 6_200,
  utilization: 0.176,
  usage: {
    userCPUTime: 310_400,
    systemCPUTime: 95_600,
    majorPageFault: 8_412,
    minorPageFault: 20_031,
    involuntaryContextSwitches: 57,
  },
  rssBytes: 1536 * 1024 * 1024,
  heapUsedBytes: 512 * 1024 * 1024,
  elapsedMs: 30_000,
  sampledAtUnixMs: 1_000_000,
  loadAverage: 219.43,
  cpuCount: 18,
};

describe("EventLoopMonitor", () => {
  it("ignores delay the loop spent idle, such as a system sleep", () => {
    const asleep: EventLoopMonitor.EventLoopReadings = {
      ...stalled,
      delayMaxNs: ms(600_000),
      activeMs: 900,
    };
    assert.isUndefined(EventLoopMonitor.stallMs(asleep));
    assert.strictEqual(EventLoopMonitor.stallMs({ ...asleep, activeMs: 600_000 }), 599_000);
  });

  it("excludes macOS sleep even when libuv counts it as active time", () => {
    const resumed = {
      ...stalled,
      delayMaxNs: ms(543_850),
      activeMs: 543_850,
      elapsedMs: 545_000,
    };
    const sleep = { startedAtMs: 456_000, endedAtMs: 1_000_000 };
    assert.isUndefined(EventLoopMonitor.stallMs(resumed, sleep));
    assert.strictEqual(EventLoopMonitor.stallMs(resumed), 542_850);
    assert.strictEqual(
      EventLoopMonitor.stallMs(resumed, { startedAtMs: 0, endedAtMs: 454_999 }),
      542_850,
    );
    assert.strictEqual(EventLoopMonitor.stallMs(resumed, { ...sleep, endedAtMs: 995_000 }), 3_850);
  });
});
