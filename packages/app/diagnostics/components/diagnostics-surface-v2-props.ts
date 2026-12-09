import type { ReactNode } from "react";
import type { ActivityCoverageAxisLabels } from "../lib/diagnostics-payload";
import type { DiagnosticsSource } from "../lib/diagnostics-source";

export type DiagnosticsSurfaceV2Props = {
  source: DiagnosticsSource;
  title: string;
  description: string;
  logs: ReactNode | null;
  coverageAxisLabels: ActivityCoverageAxisLabels;
};
