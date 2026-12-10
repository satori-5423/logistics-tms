export const ROUTE_REPLAY_DURATION_MS = 3000;
export const ROUTE_REPLAY_TICK_MS = 50;
export const ROUTE_REPLAY_STEP = ROUTE_REPLAY_TICK_MS / ROUTE_REPLAY_DURATION_MS;

export interface RouteReplayState {
  progress: number;
  playing: boolean;
}

export type RouteReplayAction =
  | { type: "play" }
  | { type: "pause" }
  | { type: "toggle" }
  | { type: "tick"; step?: number }
  | { type: "scrub"; progress: number }
  | { type: "reset" }
  | { type: "routeChanged" };

export function initialRouteReplay(): RouteReplayState {
  return { progress: 0, playing: false };
}

export function clampRouteProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function routeReplayPercent(progress: number): number {
  return Math.round(clampRouteProgress(progress) * 100);
}

export function routeReplayReducer(
  state: RouteReplayState,
  action: RouteReplayAction,
): RouteReplayState {
  switch (action.type) {
    case "play": {
      if (state.playing) return state;
      const progress = state.progress >= 1 ? 0 : clampRouteProgress(state.progress);
      return { progress, playing: true };
    }
    case "pause":
      return state.playing ? { ...state, playing: false } : state;
    case "toggle":
      return routeReplayReducer(state, { type: state.playing ? "pause" : "play" });
    case "tick": {
      if (!state.playing) return state;
      const step = action.step ?? ROUTE_REPLAY_STEP;
      const progress = clampRouteProgress(state.progress + step);
      return { progress, playing: progress < 1 };
    }
    case "scrub":
      return { progress: clampRouteProgress(action.progress), playing: false };
    case "reset":
    case "routeChanged":
      return initialRouteReplay();
  }
}
