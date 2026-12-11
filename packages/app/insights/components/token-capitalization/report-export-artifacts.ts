import { SlugPrefix } from "@repo/api/src/types/slug-prefix";
import { exportColumn as column } from "./report-export-helpers";
import type { ReportExportValue } from "./report-export-types";
import type { ReportActivity, ReportData } from "./report-model";

export function directArtifactValues(
  data: ReportData,
  turn: ReportActivity
): Record<string, ReportExportValue> {
  const artifacts = data.artifacts.filter((artifact) =>
    turn.artifactIds.includes(artifact.id)
  );
  return Object.fromEntries(
    directArtifactCategories.flatMap((category) => {
      const selected = artifacts.filter(
        (artifact) =>
          artifact.kind === category.kind ||
          category.keyPrefixes.some((prefix) =>
            artifact.key?.startsWith(prefix)
          )
      );
      return [
        [
          `${category.prefix}Ids`,
          joinedKnownValues(selected.map((artifact) => artifact.id)),
        ],
        [
          `${category.prefix}Keys`,
          joinedKnownValues(selected.map((artifact) => artifact.key)),
        ],
        [
          `${category.prefix}Urls`,
          joinedKnownValues(selected.map((artifact) => artifact.url)),
        ],
      ];
    })
  );
}

const directArtifactCategories = [
  {
    prefix: "directIss",
    label: "ISS issue",
    keyPrefixes: [`${SlugPrefix.Issue}-`, `${SlugPrefix.Feature}-`],
    kind: "Issue",
  },
  {
    prefix: "directDoc",
    label: "DOC document",
    keyPrefixes: [`${SlugPrefix.Doc}-`],
    kind: "Document",
  },
  {
    prefix: "directPlan",
    label: "PLAN implementation plan",
    keyPrefixes: [`${SlugPrefix.Plan}-`, "PLAN-"],
    kind: "Implementation plan",
  },
  {
    prefix: "directPrd",
    label: "PRD",
    keyPrefixes: [`${SlugPrefix.Prd}-`],
    kind: "PRD",
  },
  {
    prefix: "directJira",
    label: "Jira issue",
    keyPrefixes: [],
    kind: "Jira issue",
  },
  {
    prefix: "directPr",
    label: "pull request",
    keyPrefixes: [],
    kind: "Pull request",
  },
];

export const directArtifactColumns = directArtifactCategories.flatMap(
  (category) => [
    column(
      `${category.prefix}Ids`,
      `Direct linked ${category.label}: source IDs`
    ),
    column(
      `${category.prefix}Keys`,
      `Direct linked ${category.label}: source keys`
    ),
    column(
      `${category.prefix}Urls`,
      `Direct linked ${category.label}: source URLs`
    ),
  ]
);

function joinedKnownValues(values: (string | undefined)[]): string | null {
  const known = [
    ...new Set(values.filter((value): value is string => value !== undefined)),
  ];
  return known.length ? known.join("\n") : null;
}
