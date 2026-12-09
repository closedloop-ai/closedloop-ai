export const SessionEvidenceCoverage = {
  MainReadable: "mainReadable",
  Pending: "pending",
  MetadataOnly: "metadataOnly",
  NoEvidence: "noEvidence",
  NotApplicable: "notApplicable",
} as const;
export type SessionEvidenceCoverage =
  (typeof SessionEvidenceCoverage)[keyof typeof SessionEvidenceCoverage];
