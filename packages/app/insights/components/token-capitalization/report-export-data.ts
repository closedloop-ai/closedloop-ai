import {
  directArtifactColumns,
  directArtifactValues,
} from "./report-export-artifacts";
import {
  artifactColumns,
  attributionColumns,
  classificationColumns,
  groupSheetNames,
  hierarchyColumns,
  linkColumns,
  measurementColumns,
  recognitionColumns,
  reviewColumns,
  windowColumns,
} from "./report-export-columns";
import {
  exportColumn as column,
  exportRecordSheet,
} from "./report-export-helpers";
import {
  labelExportCostBasis,
  provenanceSheet,
  sessionArtifactLinksSheet,
} from "./report-export-provenance";
import {
  ReportExportCellKind as CellKind,
  type ReportExportColumn,
  type ReportExportSheet,
  type ReportExportValue,
} from "./report-export-types";
import { groupReportTurns } from "./report-grouping";
import {
  filterActivities,
  isCostUnknown,
  type ReportActivity,
  type ReportData,
  type ReportFilters,
  ReportGrouping,
  type ReportProject,
  reportGroupKey,
  resolveAccount,
  resolveReportWindow,
  totalActivities,
  UNASSIGNED_GROUP_ID,
} from "./report-model";

export function buildReportExportData(
  data: ReportData,
  filters: ReportFilters,
  exportedAt: Date
): ReportExportSheet[] {
  const window = resolveReportWindow(data, filters);
  if (!(window.valid && Number.isFinite(exportedAt.getTime()))) {
    throw new Error(
      "Cannot export a report without a valid date window and generation time"
    );
  }
  const turns = filterActivities(data, filters);
  const turnIds = new Set(turns.map((turn) => turn.turnId));
  const projectIds = new Set(turns.map((turn) => turn.projectId));
  const links = buildArtifactLinks(data, turns);
  const artifactIds = new Set(links.map((link) => link.artifactId));
  const selectedSessions = new Set(turns.map((turn) => turn.sessionId));
  const sessionLinks = (data.sessionArtifactLinks ?? []).filter((link) =>
    selectedSessions.has(link.sessionId)
  );
  for (const link of sessionLinks) {
    artifactIds.add(link.artifactId);
  }
  const selectedEvidence = {
    activityClassifications: data.activityClassifications.filter((record) =>
      turnIds.has(record.turnId)
    ),
    costAttributions: data.costAttributions.filter((record) =>
      turnIds.has(record.turnId)
    ),
    recognitionEvidence: data.recognitionEvidence.filter((record) =>
      projectIds.has(record.projectId)
    ),
    financeReviews: data.financeReviews.filter((record) =>
      turnIds.has(record.turnId)
    ),
  };
  const sheets = [
    reportSheet(data, filters, turns, exportedAt),
    ...Object.values(ReportGrouping).map((grouping) =>
      groupSheet(data, filters, turns, grouping)
    ),
    partitionSheet(
      data,
      filters,
      turns,
      "Phases",
      (turn) => `${turn.phase}\u0000${turn.activityCode}`,
      (row) => ({ phase: row.phase, activityCode: row.activityCode }),
      [
        column("phase", "Activity phase"),
        column("activityCode", "Stable activity code"),
      ]
    ),
    partitionSheet(
      data,
      filters,
      turns,
      "Daily costs",
      (turn) => turn.usageTimestamp.slice(0, 10),
      (row) => ({ date: row.usageTimestamp.slice(0, 10) }),
      [column("date", "Usage date (UTC)", CellKind.Date)]
    ),
    accountingSheet(data, filters, turns),
    turnsSheet(data, turns),
    sessionsSheet(data, filters, turns),
    exportRecordSheet(
      "Activity classifications",
      selectedEvidence.activityClassifications,
      classificationColumns
    ),
    exportRecordSheet(
      "Cost attributions",
      selectedEvidence.costAttributions.map((record) => ({
        ...record,
        costUsd: record.costCents / 100,
      })),
      attributionColumns
    ),
    exportRecordSheet(
      "Recognition evidence",
      selectedEvidence.recognitionEvidence,
      recognitionColumns
    ),
    exportRecordSheet(
      "Finance reviews",
      selectedEvidence.financeReviews,
      reviewColumns
    ),
    exportRecordSheet(
      "Artifacts",
      data.artifacts.filter((record) => artifactIds.has(record.id)),
      artifactColumns
    ),
    exportRecordSheet("Turn artifact links", links, linkColumns),
    ...(sessionLinks.length > 0
      ? [sessionArtifactLinksSheet(data, sessionLinks)]
      : []),
    partitionSheet(
      data,
      filters,
      turns,
      "Providers and models",
      (turn) => `${turn.provider}\u0000${turn.model}`,
      (row) => ({ provider: row.provider, model: row.model }),
      [column("provider", "Provider"), column("model", "Model")]
    ),
    partitionSheet(
      data,
      filters,
      turns,
      "People",
      (turn) => turn.sourceUserId ?? turn.actor,
      (row) => ({ actor: row.actor, sourceUserId: row.sourceUserId ?? null }),
      [
        column("actor", "Recorded actor"),
        column("sourceUserId", "Recorded source user ID"),
      ]
    ),
    mappingsSheet(data, turns),
    ...(data.sharedFees.length > 0 ? [sharedFeesSheet(data, filters)] : []),
    ...(data.prepaids.length > 0 ? [prepaidsSheet(data)] : []),
    ...(data.provenance ? [provenanceSheet(data.provenance)] : []),
  ];
  return labelExportCostBasis(sheets, data);
}

function reportSheet(
  data: ReportData,
  filters: ReportFilters,
  turns: ReportActivity[],
  exportedAt: Date
): ReportExportSheet {
  return exportRecordSheet(
    "Report",
    [
      {
        generatedAt: exportedAt.toISOString(),
        asOf: data.asOf,
        periodEnd: data.periodEnd,
        ...windowValues(data, filters),
        policyBasis: data.policyBasis,
        policyVersion: data.policyVersion,
        policyEffectiveFrom: data.policyEffectiveFrom,
        policyNote: data.policyNote,
        dataLabel: data.dataLabel ?? null,
        costBasis: data.costBasis ?? null,
        usageGrain: data.usageGrain ?? null,
        financeReviewState:
          data.financeReviews.length > 0
            ? "Recorded reviews supplied"
            : "Finance review not connected; eligibility is unknown",
        currency: "USD",
        range: filters.range,
        team: filters.team,
        projectId: filters.projectId,
        epicId: filters.epicId ?? "all",
        ticketId: filters.ticketId ?? "all",
        milestoneId: filters.milestoneId ?? "all",
        phase: filters.phase,
        treatment: filters.treatment,
        groupBy: filters.groupBy ?? ReportGrouping.Team,
        ...measurementValues(turns, data),
        population:
          "Included recorded usage only. Start inclusive, end exclusive. No session proration or whole-session inclusion. Original assistant-turn IDs and timestamps are preserved when recorded. Summary sheets repeat the same population; do not sum sheets together.",
        evidencePopulation:
          "Classification, attribution, recognition and review are separate source records. Artifact relationship multiplicity does not multiply costs.",
        contextPopulation:
          "Shared fees use team and timestamp only; prepaid balances are fixed whole-organization accounting-month context. Full-session context is excluded from selected totals.",
      },
    ],
    [
      column("generatedAt", "Export generated at (UTC)", CellKind.Datetime),
      column("asOf", "Source as of (UTC)", CellKind.Datetime),
      column("periodEnd", "Report period end", CellKind.Date),
      ...windowColumns,
      column("policyBasis", "Accounting basis"),
      column("policyVersion", "Policy version"),
      column("policyEffectiveFrom", "Policy effective from", CellKind.Date),
      column("policyNote", "Recognition policy and adoption context"),
      column("dataLabel", "Dataset label"),
      column("costBasis", "Cost measurement basis"),
      column("usageGrain", "Recorded usage grain"),
      column("financeReviewState", "Finance decision availability"),
      column("currency", "Currency"),
      ...[
        "range",
        "team",
        "projectId",
        "epicId",
        "ticketId",
        "milestoneId",
        "phase",
        "treatment",
        "groupBy",
      ].map((key) => column(key, `Selected ${key}`)),
      ...measurementColumns,
      column("population", "Selected usage population"),
      column("evidencePopulation", "Evidence record separation"),
      column("contextPopulation", "Different context populations"),
    ]
  );
}

function groupSheet(
  data: ReportData,
  filters: ReportFilters,
  turns: ReportActivity[],
  grouping: ReportGrouping
): ReportExportSheet {
  const groups = groupReportTurns(data, turns, grouping);
  const records = groups.map((group) => {
    const selected = turns.filter(
      (turn) => reportGroupKey(data, turn, grouping) === group.id
    );
    return {
      groupKey: group.id,
      id: group.id === UNASSIGNED_GROUP_ID ? null : group.id,
      name: group.name,
      description: group.description,
      ...aggregateHierarchyValues(data, selected),
      ...groupSourceValues(data, group.id, grouping),
      ...windowValues(data, filters),
      ...measurementValues(selected, data),
    };
  });
  return exportRecordSheet(groupSheetNames[grouping], records, [
    column("groupKey", "Report grouping key (unassigned is a report bucket)"),
    column(
      "id",
      grouping === ReportGrouping.Team
        ? "Recorded team value"
        : `${grouping} source ID`
    ),
    column("name", `${grouping} report label`),
    column("description", "Source context"),
    ...hierarchyColumns.filter(
      (item) =>
        item.key !== `${grouping}Id` &&
        item.key !== `${grouping}Name` &&
        item.key !== grouping
    ),
    ...groupSourceColumns(grouping),
    ...windowColumns,
    ...measurementColumns,
  ]);
}

function partitionSheet(
  data: ReportData,
  filters: ReportFilters,
  turns: ReportActivity[],
  name: string,
  key: (turn: ReportActivity) => string,
  describe: (turn: ReportActivity) => Record<string, ReportExportValue>,
  identityColumns: ReportExportColumn[]
): ReportExportSheet {
  const groups = partitionTurns(turns, key);
  return exportRecordSheet(
    name,
    [...groups.values()].map((records) => ({
      ...describe(records[0]),
      ...windowValues(data, filters),
      ...measurementValues(records, data),
    })),
    [...identityColumns, ...windowColumns, ...measurementColumns]
  );
}

function accountingSheet(
  data: ReportData,
  filters: ReportFilters,
  turns: ReportActivity[]
): ReportExportSheet {
  return partitionSheet(
    data,
    filters,
    turns,
    "Accounting periods",
    (turn) => {
      const mapping = resolveAccount(data, turn);
      return [
        turn.usageTimestamp.slice(0, 7),
        turn.activityCode,
        turn.treatment,
        mapping?.id ?? "unmapped",
      ].join("\u0000");
    },
    (turn) => {
      const mapping = resolveAccount(data, turn);
      return {
        period: turn.usageTimestamp.slice(0, 7),
        activityCode: turn.activityCode,
        treatment: turn.treatment,
        mappingId: mapping?.id ?? null,
        mappingVersion: mapping?.version ?? null,
        accountCode: mapping?.accountCode ?? null,
        accountName: mapping?.accountName ?? null,
        mappingState: mapping
          ? "Mapped"
          : "Unmapped; treatment remains as reported",
      };
    },
    [
      column("period", "Accounting month (UTC usage timestamp)"),
      column("activityCode", "Stable activity code"),
      column("treatment", "Reported treatment"),
      column("mappingId", "Effective mapping source ID"),
      column("mappingVersion", "Effective mapping version"),
      column("accountCode", "GL account code"),
      column("accountName", "GL account name"),
      column("mappingState", "Mapping state"),
    ]
  );
}

function turnsSheet(
  data: ReportData,
  turns: ReportActivity[]
): ReportExportSheet {
  return exportRecordSheet(
    "Turns",
    turns.map((turn) => {
      const mapping = resolveAccount(data, turn);
      return {
        ...turn,
        ...directArtifactValues(data, turn),
        ...hierarchyValues(data, turn),
        totalTokens: totalActivities([turn]).tokens,
        costUsd: turn.costCents === null ? null : turn.costCents / 100,
        mappingId: mapping?.id ?? null,
        mappingVersion: mapping?.version ?? null,
        accountCode: mapping?.accountCode ?? null,
        accountName: mapping?.accountName ?? null,
        classificationIds: data.activityClassifications
          .filter((record) => record.turnId === turn.turnId)
          .map((record) => record.id),
        attributionIds: data.costAttributions
          .filter((record) => record.turnId === turn.turnId)
          .map((record) => record.id),
        financeReviewIds: data.financeReviews
          .filter((record) => record.turnId === turn.turnId)
          .map((record) => record.id),
      };
    }),
    [
      column("id", "Usage record source ID"),
      column("turnId", "Recorded usage join ID"),
      column("sourceEventId", "Original recorded usage event ID"),
      column("sourceTurnId", "Original source turn or message ID"),
      column("sourceTurnKind", "Source turn or message kind"),
      column(
        "sourceTurnTimestamp",
        "Recorded source turn or context timestamp UTC",
        CellKind.Datetime
      ),
      column(
        "sourceTurnTimestampMeaning",
        "Source timestamp meaning (not the usage-window predicate)"
      ),
      column(
        "sourceSessionStartedAt",
        "Original session start UTC",
        CellKind.Datetime
      ),
      column("sourceUserId", "Recorded source user ID"),
      column("repoFullName", "Recorded repository"),
      column("sessionId", "Session source ID"),
      column(
        "usageTimestamp",
        "Recorded turn usage timestamp (UTC)",
        CellKind.Datetime
      ),
      column("date", "Legacy source activity date", CellKind.Date),
      ...hierarchyColumns,
      column("actor", "Recorded actor"),
      column("provider", "Provider"),
      column("model", "Model"),
      column("providerSource", "Provider identity source"),
      column("phase", "Recorded activity phase"),
      column("phaseSource", "Activity classification source"),
      column(
        "phaseConfidence",
        "Inferred activity confidence",
        CellKind.Decimal
      ),
      column(
        "sourceWorkItemRef",
        "Inferred source work-item reference (not verified attribution)"
      ),
      column("activityCode", "Stable activity code"),
      column("description", "Turn activity description"),
      column("inputTokens", "Input tokens", CellKind.Number),
      column("outputTokens", "Output tokens", CellKind.Number),
      column(
        "cachedTokens",
        "Cache-read tokens (as recorded)",
        CellKind.Number
      ),
      column(
        "cacheWriteTokens",
        "Cache-write tokens (as recorded)",
        CellKind.Number
      ),
      column("totalTokens", "Total recorded tokens", CellKind.Number),
      column("costCents", "Source cost in cents", CellKind.Number),
      column("costUsd", "Incurred service cost (USD)", CellKind.Currency),
      column("costSource", "Recorded cost source"),
      column(
        "sourceCostUsdEstimated",
        "Original estimated cost USD (source precision)",
        CellKind.Decimal
      ),
      column("arrangement", "Service pricing arrangement"),
      column("billingId", "Vendor billing source ID"),
      column("treatment", "Reported accounting treatment"),
      column("rationale", "Reported treatment rationale"),
      column("evidence", "Recorded activity evidence"),
      column("reviewedBy", "Embedded review actor (source compatibility)"),
      column(
        "reviewedAt",
        "Embedded review date (source compatibility)",
        CellKind.Datetime
      ),
      column("classificationIds", "Separate classification source IDs"),
      column("attributionIds", "Separate cost-attribution source IDs"),
      column("financeReviewIds", "Separate finance-review source IDs"),
      column("mappingId", "Effective mapping source ID"),
      column("mappingVersion", "Effective mapping version"),
      column("accountCode", "Effective GL account code"),
      column("accountName", "Effective GL account name"),
      column("artifactIds", "Direct artifact source IDs"),
      column(
        "relatedArtifactIds",
        "Related session candidate artifact IDs (not direct attribution)"
      ),
      column("artifactLinkScope", "Artifact relationship scope"),
      ...directArtifactColumns,
    ]
  );
}

function sessionsSheet(
  data: ReportData,
  filters: ReportFilters,
  turns: ReportActivity[]
): ReportExportSheet {
  return exportRecordSheet(
    "Sessions",
    [...partitionTurns(turns, (turn) => turn.sessionId)].map(
      ([sessionId, included]) => {
        const context = data.activities.filter(
          (turn) => turn.sessionId === sessionId
        );
        const full = measurementValues(context, data);
        return {
          sessionId,
          ...windowValues(data, filters),
          ...measurementValues(included, data),
          includedTurnIds: included.map((turn) => turn.turnId),
          fullContextTurnCount: full.turnCount,
          fullContextTokens: full.totalTokens,
          fullContextCostUsd: full.costUsd,
          fullContextFirstAt: full.firstIncludedAt,
          fullContextLastAt: full.lastIncludedAt,
          fullContextTurnIds: context.map((turn) => turn.turnId),
          contextNote:
            "Captured session context is not constrained by the selected report window or attribution filters and is excluded from selected report totals. This is source-snapshot context, not a guarantee of lifetime transcript completeness.",
        };
      }
    ),
    [
      column("sessionId", "Session source ID"),
      ...windowColumns,
      ...measurementColumns,
      column("includedTurnIds", "Included usage join IDs"),
      column(
        "fullContextTurnCount",
        "Captured session context: turn count (excluded)",
        CellKind.Number
      ),
      column(
        "fullContextTokens",
        "Captured session context: tokens (excluded)",
        CellKind.Number
      ),
      column(
        "fullContextCostUsd",
        "Captured session context: cost USD (excluded)",
        CellKind.Currency
      ),
      column(
        "fullContextFirstAt",
        "Captured session context: first turn UTC",
        CellKind.Datetime
      ),
      column(
        "fullContextLastAt",
        "Captured session context: last turn UTC",
        CellKind.Datetime
      ),
      column("fullContextTurnIds", "Captured session context: turn source IDs"),
      column("contextNote", "Context population exclusion"),
    ]
  );
}

function mappingsSheet(
  data: ReportData,
  turns: ReportActivity[]
): ReportExportSheet {
  const used = new Set(turns.map((turn) => resolveAccount(data, turn)?.id));
  return exportRecordSheet(
    "Account mappings",
    data.mappings.map((mapping) => ({
      ...mapping,
      usedBySelectedTurns: used.has(mapping.id),
      population:
        "All supplied mapping reference records; only effective mappings are joined to selected usage. Mapping reference rows are not cost-bearing.",
    })),
    [
      column("id", "Mapping source ID"),
      column("activityCode", "Stable activity code"),
      column("activityLabel", "Activity description"),
      column("treatment", "Mapping treatment"),
      column("accountCode", "Company GL account code"),
      column("accountName", "Company GL account name"),
      column("effectiveFrom", "Effective from (inclusive)", CellKind.Date),
      column("effectiveTo", "Effective through (inclusive)", CellKind.Date),
      column("version", "Mapping version"),
      column("usedBySelectedTurns", "Used by selected turns"),
      column("population", "Reference population"),
    ]
  );
}

function sharedFeesSheet(
  data: ReportData,
  filters: ReportFilters
): ReportExportSheet {
  const window = resolveReportWindow(data, filters);
  const fees = data.sharedFees.filter((fee) => {
    const timestamp = Date.parse(fee.usageTimestamp);
    return (
      timestamp >= window.start &&
      timestamp < window.end &&
      (filters.team === "all" || fee.team === filters.team)
    );
  });
  return exportRecordSheet(
    "Shared fees",
    fees.map((fee) => ({
      ...fee,
      costUsd: fee.costCents / 100,
      ...windowValues(data, filters),
      population:
        "Separate shared-access fee population. Team and incurred timestamp apply; project, epic, ticket, milestone, phase and treatment filters do not allocate this cost. Excluded from direct-turn totals. Token usage is not measured by this fee record.",
    })),
    [
      column("id", "Shared-fee source ID"),
      column("team", "Team"),
      column("date", "Source incurred date", CellKind.Date),
      column(
        "usageTimestamp",
        "Source incurred timestamp UTC",
        CellKind.Datetime
      ),
      column("description", "Arrangement description"),
      column("billingId", "Vendor billing source ID"),
      column("costCents", "Source fee cents", CellKind.Number),
      column("costUsd", "Shared-access expense (USD)", CellKind.Currency),
      column("accountCode", "GL account code"),
      ...windowColumns,
      column("population", "Different population and attribution basis"),
    ]
  );
}

function prepaidsSheet(data: ReportData): ReportExportSheet {
  return exportRecordSheet(
    "Prepaids",
    data.prepaids.map((prepaid) => ({
      ...prepaid,
      openingUsd: prepaid.openingCents / 100,
      additionsUsd: prepaid.additionsCents / 100,
      consumedUsd: prepaid.consumedCents / 100,
      closingUsd: prepaid.closingCents / 100,
      population:
        "Fixed whole-organization accounting-month balance, unaffected by selected report filters. Consumed services are already in turn costs where attributed. Do not add consumption again. Unused credits remain prepaid, outside incurred development costs and current expense.",
    })),
    [
      column("id", "Prepayment source ID"),
      column("description", "Arrangement description"),
      column("period", "Accounting month"),
      column("openingCents", "Source opening cents", CellKind.Number),
      column("additionsCents", "Source additions cents", CellKind.Number),
      column("consumedCents", "Source consumption cents", CellKind.Number),
      column("closingCents", "Source closing cents", CellKind.Number),
      column("openingUsd", "Opening prepaid (USD)", CellKind.Currency),
      column("additionsUsd", "Purchased credits (USD)", CellKind.Currency),
      column(
        "consumedUsd",
        "Services consumed (USD; already included)",
        CellKind.Currency
      ),
      column("closingUsd", "Closing prepaid (USD)", CellKind.Currency),
      column("population", "Different population and double-count exclusion"),
    ]
  );
}

function measurementValues(
  turns: ReportActivity[],
  data: ReportData
): Record<string, ReportExportValue> {
  const totals = totalActivities(turns);
  const financeAvailable = data.financeReviews.length > 0;
  const timestamps = turns
    .flatMap((turn) => [
      turn.usageTimestamp,
      turn.lastUsageTimestamp ?? turn.usageTimestamp,
    ])
    .sort((left, right) => Date.parse(left) - Date.parse(right));
  return {
    turnCount: turns.length,
    sessionCount: new Set(turns.map((turn) => turn.sessionId)).size,
    inputTokens: turns.reduce((sum, turn) => sum + turn.inputTokens, 0),
    outputTokens: turns.reduce((sum, turn) => sum + turn.outputTokens, 0),
    cachedTokens: turns.reduce((sum, turn) => sum + turn.cachedTokens, 0),
    cacheWriteTokens: turns.reduce(
      (sum, turn) => sum + (turn.cacheWriteTokens ?? 0),
      0
    ),
    totalTokens: totals.tokens,
    costCents: isCostUnknown(totals) ? null : totals.costCents,
    costUsd: isCostUnknown(totals) ? null : totals.costCents / 100,
    capitalizableUsd: financeAvailable ? totals.capitalizable / 100 : null,
    expenseUsd: financeAvailable ? totals.expense / 100 : null,
    reviewUsd: totals.review / 100,
    firstIncludedAt: timestamps[0] ?? null,
    lastIncludedAt: timestamps.at(-1) ?? null,
  };
}

function windowValues(
  data: ReportData,
  filters: ReportFilters
): Record<string, string> {
  const window = resolveReportWindow(data, filters);
  return {
    windowStartAt: new Date(window.start).toISOString(),
    windowEndAt: new Date(window.end).toISOString(),
  };
}

function hierarchyValues(
  data: ReportData,
  turn: ReportActivity | undefined
): Record<string, ReportExportValue> {
  const project = data.projects.find((record) => record.id === turn?.projectId);
  return {
    team: project?.team ?? null,
    projectId: turn?.projectId ?? null,
    projectName: project?.name ?? null,
    costCenter: project?.costCenter ?? null,
    assetCode: project?.assetCode ?? null,
    epicId: turn?.epicId ?? null,
    epicName:
      data.epics.find((record) => record.id === turn?.epicId)?.name ?? null,
    ticketId: turn?.ticketId ?? null,
    ticketName:
      data.tickets.find((record) => record.id === turn?.ticketId)?.name ?? null,
    milestoneId: turn?.milestoneId ?? null,
    milestoneName:
      data.milestones.find((record) => record.id === turn?.milestoneId)?.name ??
      null,
  };
}

function aggregateHierarchyValues(
  data: ReportData,
  turns: ReportActivity[]
): Record<string, ReportExportValue> {
  const contexts = turns.map((turn) => hierarchyValues(data, turn));
  return Object.fromEntries(
    hierarchyColumns.map((descriptor) => {
      const values = [
        ...new Set(
          contexts
            .map((context) => context[descriptor.key])
            .filter((value) => value !== null)
        ),
      ];
      return [descriptor.key, values.length ? values.join("\n") : null];
    })
  );
}

function groupSourceValues(
  data: ReportData,
  id: string,
  grouping: ReportGrouping
): Record<string, ReportExportValue> {
  if (grouping === ReportGrouping.Project) {
    const project = data.projects.find((record) => record.id === id);
    return {
      authorizedAt: project?.authorizedAt ?? null,
      requirementsAt: project?.requirementsAt ?? null,
      uncertaintyResolvedAt: project?.uncertaintyResolvedAt ?? null,
      readyAt: project?.readyAt ?? null,
      authorizationArtifactId: project?.authorizationArtifactId ?? null,
      artifactIds: project?.artifactIds.join("\n") ?? null,
    };
  }
  if (grouping === ReportGrouping.Milestone) {
    const milestone = data.milestones.find((record) => record.id === id);
    return {
      dueAt: milestone?.dueAt ?? null,
      completedAt: milestone?.completedAt ?? null,
      artifactIds: milestone?.artifactIds.join("\n") ?? null,
    };
  }
  if (grouping === ReportGrouping.Ticket) {
    return {
      artifactIds:
        data.tickets.find((record) => record.id === id)?.artifactId ?? null,
    };
  }
  if (grouping === ReportGrouping.Epic) {
    return {
      artifactIds:
        data.epics.find((record) => record.id === id)?.artifactIds.join("\n") ??
        null,
    };
  }
  return {};
}

function groupSourceColumns(grouping: ReportGrouping): ReportExportColumn[] {
  if (grouping === ReportGrouping.Project) {
    return [
      column("authorizedAt", "Source project authorization", CellKind.Date),
      column(
        "requirementsAt",
        "Source requirements established",
        CellKind.Date
      ),
      column(
        "uncertaintyResolvedAt",
        "Legacy uncertainty date (not a project-stage recognition criterion)",
        CellKind.Date
      ),
      column("readyAt", "Source ready-for-use date", CellKind.Date),
      column(
        "authorizationArtifactId",
        "Project authorization artifact source ID"
      ),
      column("artifactIds", "Direct project artifact source IDs"),
    ];
  }
  if (grouping === ReportGrouping.Milestone) {
    return [
      column("dueAt", "Milestone source due date", CellKind.Date),
      column("completedAt", "Milestone source completion date", CellKind.Date),
      column("artifactIds", "Direct milestone artifact source IDs"),
    ];
  }
  return grouping === ReportGrouping.Team
    ? []
    : [column("artifactIds", "Direct artifact source IDs")];
}

function partitionTurns(
  turns: ReportActivity[],
  key: (turn: ReportActivity) => string
): Map<string, ReportActivity[]> {
  const groups = new Map<string, ReportActivity[]>();
  for (const turn of turns) {
    const groupKey = key(turn);
    const records = groups.get(groupKey);
    if (records) {
      records.push(turn);
    } else {
      groups.set(groupKey, [turn]);
    }
  }
  return groups;
}

type ArtifactLink = {
  turnId: string;
  usageRecordId: string;
  sessionId: string;
  usageTimestamp: string;
  scope: string;
  ownerId: string;
  artifactId: string;
  artifactKey: string | null;
  artifactKind: string | null;
  artifactUrl: string | null;
  artifactCreatedAt: string | null;
  artifactUpdatedAt: string | null;
};

function buildArtifactLinks(
  data: ReportData,
  turns: ReportActivity[]
): ArtifactLink[] {
  const links: ArtifactLink[] = [];
  for (const turn of turns) {
    const scopes: { scope: string; ownerId: string; artifactIds: string[] }[] =
      [{ scope: "Turn", ownerId: turn.turnId, artifactIds: turn.artifactIds }];
    const project = data.projects.find(
      (record) => record.id === turn.projectId
    );
    if (project) {
      scopes.push(
        {
          scope: "Project",
          ownerId: project.id,
          artifactIds: project.artifactIds,
        },
        {
          scope: "Project authorization",
          ownerId: project.id,
          artifactIds: authorizationArtifactIds(project),
        }
      );
    }
    const epic = data.epics.find((record) => record.id === turn.epicId);
    const ticket = data.tickets.find((record) => record.id === turn.ticketId);
    const milestone = data.milestones.find(
      (record) => record.id === turn.milestoneId
    );
    if (epic) {
      scopes.push({
        scope: "Epic",
        ownerId: epic.id,
        artifactIds: epic.artifactIds,
      });
    }
    if (ticket) {
      scopes.push({
        scope: "Ticket",
        ownerId: ticket.id,
        artifactIds: [ticket.artifactId],
      });
    }
    if (milestone) {
      scopes.push({
        scope: "Milestone",
        ownerId: milestone.id,
        artifactIds: milestone.artifactIds,
      });
    }
    scopes.push(
      ...data.activityClassifications
        .filter((record) => record.turnId === turn.turnId)
        .map((record) => ({
          scope: "Activity classification",
          ownerId: record.id,
          artifactIds: record.artifactIds,
        })),
      ...data.costAttributions
        .filter((record) => record.turnId === turn.turnId)
        .map((record) => ({
          scope: "Cost attribution",
          ownerId: record.id,
          artifactIds: record.artifactIds,
        })),
      ...data.recognitionEvidence
        .filter((record) => record.projectId === turn.projectId)
        .map((record) => ({
          scope: "Recognition evidence",
          ownerId: record.id,
          artifactIds: record.artifactIds,
        })),
      ...data.financeReviews
        .filter((record) => record.turnId === turn.turnId)
        .map((record) => ({
          scope: "Finance review",
          ownerId: record.id,
          artifactIds: record.artifactIds,
        }))
    );
    for (const scope of scopes) {
      for (const artifactId of new Set(scope.artifactIds)) {
        const artifact = data.artifacts.find(
          (record) => record.id === artifactId
        );
        links.push({
          turnId: turn.turnId,
          usageRecordId: turn.id,
          sessionId: turn.sessionId,
          usageTimestamp: turn.usageTimestamp,
          scope: scope.scope,
          ownerId: scope.ownerId,
          artifactId,
          artifactKey: artifact?.key ?? null,
          artifactKind: artifact?.kind ?? null,
          artifactUrl: artifact?.url ?? null,
          artifactCreatedAt: artifact?.createdAt ?? null,
          artifactUpdatedAt: artifact?.updatedAt ?? null,
        });
      }
    }
  }
  return links;
}

function authorizationArtifactIds(project: ReportProject): string[] {
  return project.authorizationArtifactId
    ? [project.authorizationArtifactId]
    : [];
}
