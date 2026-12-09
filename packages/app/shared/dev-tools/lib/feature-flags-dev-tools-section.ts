"use client";

import {
  FEATURE_FLAG_OVERRIDES_STORAGE_KEY,
  isOverridableFeatureFlagKey,
} from "@repo/api/src/types/feature-flag-overrides";
import { useMemo } from "react";
import { ArtifactFlag } from "../../lib/artifact-flags";
// biome-ignore lint/performance/noNamespaceImport: this module's export set IS the canonical flag-key registry. A named-import list would restate every key, and a key added there would silently never appear in the overlay.
import * as FeatureFlagKeys from "../../lib/feature-flags";
import { useCheckedFeatureFlags } from "../hooks/use-checked-feature-flags";
import { useFeatureFlagProductionValue } from "../hooks/use-feature-flag-production-value";
import {
  DEV_TOOLS_ALL_FLAGS_LABEL,
  DEV_TOOLS_FEATURE_FLAGS_TITLE,
  DEV_TOOLS_ON_THIS_PAGE_LABEL,
} from "./dev-tools-copy";
import type { DevToolsControl, DevToolsSection } from "./dev-tools-registry";

const FLAG_KEY_EXPORT_NAME = /_FEATURE_FLAG_KEY$/;

export const FEATURE_FLAGS_DEV_TOOLS_SECTION: DevToolsSection = {
  id: "feature-flags",
  title: DEV_TOOLS_FEATURE_FLAGS_TITLE,
  storageKey: FEATURE_FLAG_OVERRIDES_STORAGE_KEY,
  controls: collectFeatureFlagKeys(FeatureFlagKeys).map(toControl),
  highlight: {
    useControls: useCheckedFeatureFlagControls,
    showAllLabel: DEV_TOOLS_ALL_FLAGS_LABEL,
    heading: DEV_TOOLS_ON_THIS_PAGE_LABEL,
  },
  useDefaultValue: useFeatureFlagProductionValue,
};

export function collectFeatureFlagKeys(
  moduleExports: Readonly<Record<string, unknown>>
): string[] {
  const keys = new Set<string>(Object.values(ArtifactFlag));
  for (const [exportName, value] of Object.entries(moduleExports)) {
    if (typeof value === "string" && FLAG_KEY_EXPORT_NAME.test(exportName)) {
      keys.add(value);
    }
  }
  return [...keys]
    .filter(isOverridableFeatureFlagKey)
    .sort((a, b) => a.localeCompare(b));
}

function useCheckedFeatureFlagControls(): readonly DevToolsControl[] {
  const checked = useCheckedFeatureFlags();
  return useMemo(
    () =>
      [...checked]
        .filter(isOverridableFeatureFlagKey)
        .sort((a, b) => a.localeCompare(b))
        .map(toControl),
    [checked]
  );
}

function toControl(key: string): DevToolsControl {
  return { id: key, label: key };
}
