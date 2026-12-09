import {
  exportColumn as column,
  exportRecordSheet,
} from "./report-export-helpers";
import {
  ReportExportCellKind as CellKind,
  type ReportExportSheet,
} from "./report-export-types";
import {
  ReportCostBasis,
  type ReportData,
  type ReportProvenance,
} from "./report-model";

export function provenanceSheet(provenance: ReportProvenance) {
  return exportRecordSheet(
    "Data provenance",
    [
      {
        ...provenance,
        unavailableFields: provenance.unavailableFields.join("\n"),
        notes: provenance.notes.join("\n"),
      },
    ],
    [
      column(
        "capturedAt",
        "Source snapshot captured at UTC",
        CellKind.Datetime
      ),
      column("source", "Source system"),
      column("scope", "Captured source scope"),
      column("queryWindowStart", "Snapshot query start UTC", CellKind.Datetime),
      column("queryWindowEnd", "Snapshot query end UTC", CellKind.Datetime),
      column(
        "sourceEventCount",
        "Source usage events in scope",
        CellKind.Number
      ),
      column("capturedEventCount", "Captured usage events", CellKind.Number),
      column("capturedSessionCount", "Captured sessions", CellKind.Number),
      column(
        "unavailableFields",
        "Not-connected capabilities or missing source fields"
      ),
      column("notes", "Source limitations and join basis"),
    ]
  );
}

export function labelExportCostBasis(
  sheets: ReportExportSheet[],
  data: ReportData
): ReportExportSheet[] {
  if (data.costBasis !== ReportCostBasis.Estimated) {
    return sheets;
  }
  return sheets.map((sheet) => ({
    ...sheet,
    columns: sheet.columns.map((column) => {
      let label = column.label;
      if (column.key === "costUsd") {
        label = "Estimated usage cost (USD)";
      } else if (column.key === "reviewUsd") {
        label = "Unreviewed estimated cost (USD)";
      } else if (column.key === "fullContextCostUsd") {
        label = "Captured session context: estimated cost USD (excluded)";
      }
      return { ...column, label };
    }),
  }));
}

export function sessionArtifactLinksSheet(
  data: ReportData,
  links: NonNullable<ReportData["sessionArtifactLinks"]>
) {
  const artifacts = new Map(
    data.artifacts.map((artifact) => [artifact.id, artifact])
  );
  const rows = links.map((link) => {
    const artifact = artifacts.get(link.artifactId);
    return {
      ...link,
      artifactKey: artifact?.key ?? null,
      artifactKind: artifact?.kind ?? null,
      artifactTitle: artifact?.title ?? null,
      artifactUrl: artifact?.url ?? null,
    };
  });
  return exportRecordSheet("Session artifact links", rows, [
    column("id", "Observed relationship ID"),
    column("sessionId", "Recorded session ID"),
    column("artifactId", "Related artifact ID"),
    column("artifactKey", "Related artifact source key"),
    column("artifactKind", "Related artifact kind"),
    column("artifactTitle", "Related artifact title or recorded identifier"),
    column("artifactUrl", "Related artifact source URL"),
    column("status", "Recorded relationship status"),
    column("method", "Source relationship method"),
    column("relation", "Recorded candidate relation (not cost attribution)"),
    column("observedAt", "Relationship observed at UTC", CellKind.Datetime),
  ]);
}
