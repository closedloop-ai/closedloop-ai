export const DiagnosticsSectionId = {
  Repos: "repos",
  Backfill: "backfill",
  Links: "links",
  Withheld: "withheld",
  Coverage: "coverage",
  Logs: "logs",
} as const;
export type DiagnosticsSectionId =
  (typeof DiagnosticsSectionId)[keyof typeof DiagnosticsSectionId];

export type DiagnosticsSection = {
  readonly id: DiagnosticsSectionId;

  readonly label: string;

  readonly optional: boolean;
};

export const DIAGNOSTICS_SECTIONS: readonly DiagnosticsSection[] = [
  { id: DiagnosticsSectionId.Repos, label: "Repos", optional: false },
  { id: DiagnosticsSectionId.Backfill, label: "Backfill", optional: false },
  { id: DiagnosticsSectionId.Links, label: "Links", optional: false },
  { id: DiagnosticsSectionId.Withheld, label: "Withheld", optional: true },
  { id: DiagnosticsSectionId.Coverage, label: "Coverage", optional: true },
  { id: DiagnosticsSectionId.Logs, label: "Gateway Logs", optional: true },
];

export const DEFAULT_DIAGNOSTICS_SECTION_ID = DiagnosticsSectionId.Repos;

export function visibleDiagnosticsSections(
  available: readonly DiagnosticsSectionId[]
): readonly DiagnosticsSection[] {
  return DIAGNOSTICS_SECTIONS.filter(
    (section) => !section.optional || available.includes(section.id)
  );
}

export const DIAGNOSTICS_OPTIONAL_READ_SECTION_IDS: readonly DiagnosticsSectionId[] =
  [DiagnosticsSectionId.Coverage];
