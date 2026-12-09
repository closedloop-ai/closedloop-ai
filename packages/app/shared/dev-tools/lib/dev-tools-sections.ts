import { createDevToolsRegistry } from "./dev-tools-registry";
import { FEATURE_FLAGS_DEV_TOOLS_SECTION } from "./feature-flags-dev-tools-section";

export const DEV_TOOLS_REGISTRY = createDevToolsRegistry([
  FEATURE_FLAGS_DEV_TOOLS_SECTION,
]);
