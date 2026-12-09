import { Harness, HarnessValues } from "@repo/lib/harness/types";
import { scannedHarnessLabel } from "./harness-display-label";

export const ANALYZED_SESSION_SOURCES: readonly Harness[] = HarnessValues;

export const ANALYZED_SESSION_SOURCES_WITHOUT_GROK: readonly Harness[] =
  HarnessValues.filter((harness) => harness !== Harness.Grok);

export function formatAnalyzedSessionSources(
  sources: readonly Harness[],
  type: Intl.ListFormatType = "conjunction"
): string {
  return new Intl.ListFormat("en", { style: "long", type }).format(
    sources.map(scannedHarnessLabel)
  );
}
