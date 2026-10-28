export interface RouteMapCoordinate {
  latitude: number;
  longitude: number;
  status?: string;
  occurredAt?: string;
}

export interface ProjectedRoutePoint extends RouteMapCoordinate {
  x: number;
  y: number;
}

export interface RouteMapProjection {
  points: ProjectedRoutePoint[];
  path: string;
  viewBox: string;
  width: number;
  height: number;
  padding: number;
}

const MIN_EXTENT = 1e-9;

export function isValidRoutePoint(point: RouteMapCoordinate): boolean {
  return (
    Number.isFinite(point.latitude) &&
    Number.isFinite(point.longitude) &&
    point.latitude >= -90 &&
    point.latitude <= 90 &&
    point.longitude >= -180 &&
    point.longitude <= 180
  );
}

/**
 * Keeps consecutive longitudes within 180 degrees so a route crossing the
 * antimeridian does not stretch across the whole world.
 */
export function unwrapLongitudes(longitudes: readonly number[]): number[] {
  if (longitudes.length === 0) return [];
  const out = [longitudes[0]!];
  for (let index = 1; index < longitudes.length; index += 1) {
    let longitude = longitudes[index]!;
    const previous = out[index - 1]!;
    while (longitude - previous > 180) longitude -= 360;
    while (longitude - previous < -180) longitude += 360;
    out.push(longitude);
  }
  return out;
}

/**
 * Projects a route into a fitted SVG viewport. The horizontal axis is corrected
 * by the mean latitude so the route keeps its aspect ratio instead of being
 * stretched when the container changes width.
 */
export function projectRoute(
  points: readonly RouteMapCoordinate[],
  width: number,
  height: number,
  padding = 28,
): RouteMapProjection | null {
  const valid = points.filter(isValidRoutePoint);
  if (valid.length === 0) return null;

  const viewportWidth = Number.isFinite(width) && width > 0 ? width : 640;
  const viewportHeight = Number.isFinite(height) && height > 0 ? height : 320;
  const appliedPadding = Math.max(
    0,
    Math.min(padding, Math.max(0, Math.min(viewportWidth, viewportHeight) / 2 - 1)),
  );

  const meanLatitude = valid.reduce((sum, point) => sum + point.latitude, 0) / valid.length;
  const longitudeScale = Math.max(Math.cos((meanLatitude * Math.PI) / 180), 0.05);
  const unwrapped = unwrapLongitudes(valid.map((point) => point.longitude));
  const planar = valid.map((point, index) => ({
    point,
    x: unwrapped[index]! * longitudeScale,
    y: -point.latitude,
  }));

  const minX = Math.min(...planar.map((point) => point.x));
  const maxX = Math.max(...planar.map((point) => point.x));
  const minY = Math.min(...planar.map((point) => point.y));
  const maxY = Math.max(...planar.map((point) => point.y));
  const extentX = maxX - minX;
  const extentY = maxY - minY;
  const availableWidth = Math.max(1, viewportWidth - appliedPadding * 2);
  const availableHeight = Math.max(1, viewportHeight - appliedPadding * 2);

  let projected: ProjectedRoutePoint[];

  if (extentX <= MIN_EXTENT && extentY <= MIN_EXTENT) {
    const centerX = viewportWidth / 2;
    const centerY = viewportHeight / 2;
    projected = planar.map(({ point }) => ({ ...point, x: centerX, y: centerY }));
  } else {
    const scale = Math.min(
      extentX > MIN_EXTENT ? availableWidth / extentX : Number.POSITIVE_INFINITY,
      extentY > MIN_EXTENT ? availableHeight / extentY : Number.POSITIVE_INFINITY,
    );
    const appliedScale = Number.isFinite(scale) ? scale : 1;
    const drawnWidth = extentX * appliedScale;
    const drawnHeight = extentY * appliedScale;
    const offsetX = appliedPadding + (availableWidth - drawnWidth) / 2 - minX * appliedScale;
    const offsetY = appliedPadding + (availableHeight - drawnHeight) / 2 - minY * appliedScale;
    projected = planar.map(({ point, x, y }) => ({
      ...point,
      x: x * appliedScale + offsetX,
      y: y * appliedScale + offsetY,
    }));
  }

  const path = projected
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)},${point.y.toFixed(2)}`)
    .join(" ");

  return {
    points: projected,
    path,
    viewBox: `0 0 ${viewportWidth} ${viewportHeight}`,
    width: viewportWidth,
    height: viewportHeight,
    padding: appliedPadding,
  };
}
