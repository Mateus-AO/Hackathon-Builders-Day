import type {
  LatLng,
  RankedRoute,
  Stop,
  TransitMode,
  TransitSignalProvider,
  VehicleSegment,
  WalkSegment,
} from "@/domain/types";
import type { ArrivalLookup } from "@/lib/arrivals";

export type CompactStopTuple = readonly [stopId: string, name: string, lat: number, lng: number];

export type CompactPattern = {
  readonly id: string;
  readonly line: string;
  readonly mode: TransitMode;
  readonly fareCents: number;
  readonly headwaySeconds: number;
  readonly stops: readonly number[];
  readonly durations: readonly number[];
};

export type CompactTransitDataset = {
  readonly version: 1;
  readonly source: string;
  readonly stops: readonly CompactStopTuple[];
  readonly patterns: readonly CompactPattern[];
};

export type VehicleGraphEdge = {
  readonly kind: "vehicle";
  readonly id: string;
  readonly fromIdx: number;
  readonly toIdx: number;
  readonly mode: TransitMode;
  readonly patternId: string;
  readonly line: string;
  readonly durationSeconds: number;
  readonly fareCents: number;
  readonly headwaySeconds: number;
  readonly segment: VehicleSegment;
};

export type WalkGraphEdge = {
  readonly kind: "walk";
  readonly id: string;
  readonly fromIdx: number;
  readonly toIdx: number;
  readonly durationSeconds: number;
  readonly segment: WalkSegment;
};

export type GraphEdge = VehicleGraphEdge | WalkGraphEdge;

export type NearbyStop = {
  readonly stopIdx: number;
  readonly stop: Stop;
  readonly distanceMeters: number;
};

export type SpatialIndex = {
  findNearby(location: LatLng, radiusMeters: number, maxResults?: number): NearbyStop[];
};

export type TransitGraph = {
  readonly source: string;
  readonly stops: readonly Stop[];
  readonly stopIndexById: ReadonlyMap<string, number>;
  readonly edgesByStop: readonly (readonly GraphEdge[])[];
  readonly edgeById: ReadonlyMap<string, GraphEdge>;
  readonly spatialIndex: SpatialIndex;
};

export type AvoidedClosure = {
  readonly segmentId: string;
  readonly location: LatLng;
  readonly reasons: readonly string[];
};

export type RoutingResult = {
  readonly routes: RankedRoute[];
  readonly signalSource: TransitSignalProvider["source"];
  readonly avoidedClosures: readonly AvoidedClosure[];
};

export type RoutingOptions = {
  readonly graph?: TransitGraph;
  readonly signalProvider?: TransitSignalProvider;
  /** Maximum walking radius from origin/destination to access transit stops (meters). */
  readonly maxAccessWalkMeters?: number;
  /** Maximum number of vehicle boardings allowed in a single route (default: 3, i.e. 2 transfers). */
  readonly maxBoardings?: number;
  /** Previsões de chegada por parada e linha (padrão: snapshot do modelo do Theo). */
  readonly arrivals?: ArrivalLookup;
};
