import { describe, expect, it } from "vitest";
import {
  initialRouteReplay,
  ROUTE_REPLAY_DURATION_MS,
  ROUTE_REPLAY_STEP,
  ROUTE_REPLAY_TICK_MS,
  routeReplayPercent,
  routeReplayReducer,
  type RouteReplayState,
} from "./replay.ts";

function tick(state: RouteReplayState, count: number): RouteReplayState {
  let next = state;
  for (let index = 0; index < count; index += 1) {
    next = routeReplayReducer(next, { type: "tick" });
  }
  return next;
}

describe("route replay timing", () => {
  it("finishes the route in about 2 to 4 seconds", () => {
    expect(ROUTE_REPLAY_DURATION_MS).toBeGreaterThanOrEqual(2000);
    expect(ROUTE_REPLAY_DURATION_MS).toBeLessThanOrEqual(4000);
    const ticks = Math.ceil(1 / ROUTE_REPLAY_STEP);
    expect(ticks * ROUTE_REPLAY_TICK_MS).toBeGreaterThanOrEqual(2000);
    expect(ticks * ROUTE_REPLAY_TICK_MS).toBeLessThanOrEqual(4000);
  });
});

describe("routeReplayReducer", () => {
  it("advances while playing and stops at the end", () => {
    const started = routeReplayReducer(initialRouteReplay(), { type: "play" });
    expect(started).toEqual({ progress: 0, playing: true });

    const halfway = tick(started, Math.floor(0.5 / ROUTE_REPLAY_STEP));
    expect(halfway.playing).toBe(true);
    expect(halfway.progress).toBeGreaterThan(0.45);
    expect(halfway.progress).toBeLessThan(0.55);

    const finished = tick(started, Math.ceil(1 / ROUTE_REPLAY_STEP) + 2);
    expect(finished.progress).toBe(1);
    expect(finished.playing).toBe(false);
  });

  it("holds progress when paused", () => {
    const started = routeReplayReducer(initialRouteReplay(), { type: "play" });
    const advanced = tick(started, 10);
    const paused = routeReplayReducer(advanced, { type: "toggle" });
    expect(paused.playing).toBe(false);
    expect(paused.progress).toBe(advanced.progress);
    expect(tick(paused, 5)).toEqual(paused);
  });

  it("resets to the beginning and stops playback", () => {
    const playing = routeReplayReducer({ progress: 0.4, playing: true }, { type: "reset" });
    expect(playing).toEqual({ progress: 0, playing: false });
  });

  it("restarts from zero when play is pressed at the end", () => {
    expect(routeReplayReducer({ progress: 1, playing: false }, { type: "play" })).toEqual({
      progress: 0,
      playing: true,
    });
  });

  it("scrubs with clamping and pauses", () => {
    expect(
      routeReplayReducer({ progress: 0.2, playing: true }, { type: "scrub", progress: 0.75 }),
    ).toEqual({ progress: 0.75, playing: false });
    expect(
      routeReplayReducer(initialRouteReplay(), { type: "scrub", progress: 2 }),
    ).toEqual({ progress: 1, playing: false });
    expect(
      routeReplayReducer(initialRouteReplay(), { type: "scrub", progress: Number.NaN }),
    ).toEqual({ progress: 0, playing: false });
  });

  it("resets when the route events change", () => {
    expect(routeReplayReducer({ progress: 0.6, playing: true }, { type: "routeChanged" })).toEqual({
      progress: 0,
      playing: false,
    });
  });
});

describe("routeReplayPercent", () => {
  it("rounds and clamps progress percentages", () => {
    expect(routeReplayPercent(0)).toBe(0);
    expect(routeReplayPercent(0.456)).toBe(46);
    expect(routeReplayPercent(1)).toBe(100);
    expect(routeReplayPercent(2)).toBe(100);
  });
});
