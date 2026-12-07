import type { FeedBox } from '@/features/map/feed';

// Where the place picker's map opens, and what a centre the map reports means as a place to save.
// Plain numbers only, so none of it needs the native map.

export type Place = { lat: number; lon: number };
export type LngLat = [lon: number, lat: number];
export type StartView = { center: LngLat; zoom: number };

const RADIANS = Math.PI / 180;
// Close enough to tell one street from the next.
const PLACE_ZOOM = 12;
const MIN_ZOOM = 1;
const MAX_ZOOM = 14;
// The map's world is this many points wide at zoom 0; a phone held upright is about 390 wide.
const WORLD_POINTS = 512;
const NOMINAL_WIDTH = 390;
const WORLD_VIEW: StartView = { center: [0, 20], zoom: MIN_ZOOM };

// Five decimals is about a metre; `+ 0` turns a rounded -0 into 0.
const round5 = (value: number) => Math.round(value * 1e5) / 1e5 + 0;

/**
 * A place the server takes from a map centre: the longitude wrapped into [-180, 180] (the map
 * reports one past the antimeridian once panned into another copy of the world), the latitude
 * clamped to [-90, 90], both to 5 decimals. Null for a value that is not a number.
 */
export function placeAt(lon: number, lat: number): Place | null {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  const wrapped = lon >= -180 && lon <= 180 ? lon : ((((lon + 180) % 360) + 360) % 360) - 180;
  return { lat: round5(Math.min(90, Math.max(-90, lat))), lon: round5(wrapped) };
}

/** The place of a `[longitude, latitude]` pair as the map reports it, or null when it is not one. */
export function placeOf(point: unknown): Place | null {
  if (!Array.isArray(point) || point.length < 2) return null;
  const [lon, lat] = point as unknown[];
  return typeof lon === 'number' && typeof lat === 'number' ? placeAt(lon, lat) : null;
}

/** Web Mercator y of a latitude, 0 at the top of the world and 1 at the bottom. */
const mercatorY = (lat: number) =>
  0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * RADIANS) / 2)) / (2 * Math.PI);
const latitudeOf = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RADIANS;

/**
 * The view that shows a feed box on a phone: its centre, which for a box across the antimeridian
 * (west east of east) lies on the shorter side, and the zoom at which its width fills the phone.
 * The latitude is the middle of the box on the map, not the average of its edges. Null for a
 * box that is not one.
 */
export function boxView([south, west, north, east]: FeedBox): StartView | null {
  if (![south, west, north, east].every(Number.isFinite) || north < south) return null;
  const span = east >= west ? east - west : east + 360 - west;
  const centre = placeAt(west + span / 2, latitudeOf((mercatorY(south) + mercatorY(north)) / 2));
  if (!centre) return null;
  const zoom = Math.log2((NOMINAL_WIDTH * 360) / (WORLD_POINTS * span));
  return {
    center: [centre.lon, centre.lat],
    zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)),
  };
}

/** The saved place when there is one, else the live map's box, else the world. */
export function startViewOf(saved: Place | null, box: FeedBox): StartView {
  const place = saved && placeAt(saved.lon, saved.lat);
  if (place) return { center: [place.lon, place.lat], zoom: PLACE_ZOOM };
  return boxView(box) ?? WORLD_VIEW;
}
