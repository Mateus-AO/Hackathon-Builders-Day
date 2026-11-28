import type { LatLng, Stop } from "@/domain/types";
import type { NearbyStop, SpatialIndex } from "./types";

const METERS_PER_DEGREE = 111_320;
const RIO_COS_LAT = Math.cos((-22.9068 * Math.PI) / 180);

/** Realistic urban walking speed (~4.5 km/h). */
export const WALK_SPEED_METERS_PER_SECOND = 1.25;

/**
 * Fast planar distance in meters between two coordinates at city scale.
 */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const cosLat = Math.cos((((a.lat + b.lat) * 0.5) * Math.PI) / 180);
  const dx = (b.lng - a.lng) * cosLat * METERS_PER_DEGREE;
  const dy = (b.lat - a.lat) * METERS_PER_DEGREE;
  return Math.hypot(dx, dy);
}

export function walkDurationSeconds(meters: number): number {
  return Math.max(15, Math.round(meters / WALK_SPEED_METERS_PER_SECOND));
}

export function midpoint(path: readonly LatLng[]): LatLng {
  if (path.length === 0) {
    return { lat: -22.9068, lng: -43.1729 };
  }
  const mid = path[Math.floor(path.length / 2)];
  return mid ?? path[0]!;
}

const CELL_SIZE_DEGREES = 0.0025; // ~278m latitude, ~256m longitude in Rio

function cellKey(latCell: number, lngCell: number): string {
  return `${latCell}:${lngCell}`;
}

export function createSpatialStopIndex(stops: readonly Stop[]): SpatialIndex {
  const buckets = new Map<string, number[]>();

  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i];
    if (!stop) continue;
    const latCell = Math.floor(stop.location.lat / CELL_SIZE_DEGREES);
    const lngCell = Math.floor(stop.location.lng / CELL_SIZE_DEGREES);
    const key = cellKey(latCell, lngCell);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.push(i);
    } else {
      buckets.set(key, [i]);
    }
  }

  return {
    findNearby(location: LatLng, radiusMeters: number, maxResults = 16): NearbyStop[] {
      const latDelta = Math.ceil(radiusMeters / (CELL_SIZE_DEGREES * METERS_PER_DEGREE));
      const lngDelta = Math.ceil(radiusMeters / (CELL_SIZE_DEGREES * METERS_PER_DEGREE * RIO_COS_LAT));
      const centerLatCell = Math.floor(location.lat / CELL_SIZE_DEGREES);
      const centerLngCell = Math.floor(location.lng / CELL_SIZE_DEGREES);

      const matches: NearbyStop[] = [];
      for (let dLat = -latDelta; dLat <= latDelta; dLat++) {
        for (let dLng = -lngDelta; dLng <= lngDelta; dLng++) {
          const bucket = buckets.get(cellKey(centerLatCell + dLat, centerLngCell + dLng));
          if (!bucket) continue;
          for (const stopIdx of bucket) {
            const stop = stops[stopIdx];
            if (!stop) continue;
            const dist = distanceMeters(location, stop.location);
            if (dist <= radiusMeters) {
              matches.push({ stopIdx, stop, distanceMeters: dist });
            }
          }
        }
      }

      matches.sort((a, b) => a.distanceMeters - b.distanceMeters);
      return matches.length > maxResults ? matches.slice(0, maxResults) : matches;
    },
  };
}
