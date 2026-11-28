export { createRoutingEngine, planRoutes, planRoutesDetailed } from "./engine";
export { distanceMeters, walkDurationSeconds } from "./geo";
export {
  buildDatasetFromGtfs,
  getDefaultRioGraph,
  loadTransitGraph,
  mergeDatasets,
  parseGtfsCsv,
  type GtfsTextFiles,
} from "./gtfs";
export { RIO_METRO_VLT_DATASET } from "./metro-vlt";
export type {
  AvoidedClosure,
  CompactPattern,
  CompactStopTuple,
  CompactTransitDataset,
  GraphEdge,
  RoutingOptions,
  RoutingResult,
  TransitGraph,
} from "./types";
