import type { DiagnosticsPayload } from "./diagnostics-payload";
import type { DiagnosticsSectionId } from "./diagnostics-sections";

export const DiagnosticsTransportStatus = {
  Loading: "loading",
  Ready: "ready",
  Unavailable: "unavailable",
} as const;
export type DiagnosticsTransportStatus =
  (typeof DiagnosticsTransportStatus)[keyof typeof DiagnosticsTransportStatus];

export type DiagnosticsCommand = {
  readonly busy: boolean;
  readonly run: () => void;
};

export type DiagnosticsSource = {
  readonly status: DiagnosticsTransportStatus;
  readonly payload: DiagnosticsPayload | null;
  readonly errorMessage: string | null;
  readonly availableSections: readonly DiagnosticsSectionId[];
  readonly settledSections: readonly DiagnosticsSectionId[];
  readonly unservableReason: string | null;
  readonly refresh: DiagnosticsCommand;
  readonly autoRefresh: {
    readonly enabled: boolean;
    readonly toggle: () => void;
  } | null;
  readonly onSectionChange: (sectionId: DiagnosticsSectionId) => void;
};
