import {
  HOST_CAPABILITY,
  type SurfaceCapabilityKinds,
} from "../../shared/lib/surface-capability-kind";
import type { SearchSurfaceV2Props } from "./search-surface-v2-props";

export const SEARCH_SURFACE_V2_CAPABILITY_KINDS = {
  onActivateResult: HOST_CAPABILITY,
} as const satisfies SurfaceCapabilityKinds<SearchSurfaceV2Props>;
