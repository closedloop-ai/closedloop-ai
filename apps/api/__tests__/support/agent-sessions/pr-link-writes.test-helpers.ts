type CallRecorder = { mock: { calls: unknown[][] } };

const SESSION_BRANCH_LINK_INSERT = "INSERT INTO artifact_links";
const SCALAR_BINDS = 3;
const COLUMN_ARRAYS = 6;

export type CapturedPrLinkWrite = {
  id: string;
  organizationId: string;
  sourceId: string;
  targetId: string;
  linkType: string;
  metadata: Record<string, unknown>;
  branchParticipation: string | null;
  branchParticipationMethod: string | null;
  branchParticipationObservedAt: Date | null;
};

function isTemplateStrings(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.every((part) => typeof part === "string")
  );
}

export function prLinkInsertStatements(executeRaw: CallRecorder): unknown[][] {
  return executeRaw.mock.calls.filter(
    (call) =>
      isTemplateStrings(call[0]) &&
      call[0].join("").includes(SESSION_BRANCH_LINK_INSERT)
  );
}

export function capturedPrLinkWrites(
  executeRaw: CallRecorder
): CapturedPrLinkWrite[] {
  return prLinkInsertStatements(executeRaw).flatMap(decodePrLinkRows);
}

export function decodePrLinkRows(
  call: readonly unknown[]
): CapturedPrLinkWrite[] {
  const [strings, ...binds] = call;
  if (
    !(
      isTemplateStrings(strings) &&
      strings.join("").includes(SESSION_BRANCH_LINK_INSERT)
    )
  ) {
    return [];
  }
  const [organizationId, sourceId, linkType] = binds;
  const columns = binds.slice(SCALAR_BINDS, SCALAR_BINDS + COLUMN_ARRAYS);
  const [ids, targetIds, metadata, participation, method, observedAt] =
    columns as unknown[][];
  return (targetIds ?? []).map((targetId, index) => ({
    id: String(ids?.[index]),
    organizationId: String(organizationId),
    sourceId: String(sourceId),
    targetId: String(targetId),
    linkType: String(linkType),
    metadata: JSON.parse(String(metadata?.[index])),
    branchParticipation: (participation?.[index] as string | null) ?? null,
    branchParticipationMethod: (method?.[index] as string | null) ?? null,
    branchParticipationObservedAt: observedAt?.[index]
      ? new Date(String(observedAt[index]))
      : null,
  }));
}

type PrLinkWriteData = Pick<
  CapturedPrLinkWrite,
  | "metadata"
  | "branchParticipation"
  | "branchParticipationMethod"
  | "branchParticipationObservedAt"
>;

export function prLinkUpserts(executeRaw: CallRecorder): Array<{
  where: {
    sourceId_targetId_linkType: {
      sourceId: string;
      targetId: string;
      linkType: string;
    };
  };
  create: CapturedPrLinkWrite;
  update: PrLinkWriteData;
}> {
  return capturedPrLinkWrites(executeRaw).map((row) => ({
    where: {
      sourceId_targetId_linkType: {
        sourceId: row.sourceId,
        targetId: row.targetId,
        linkType: row.linkType,
      },
    },
    create: row,
    update: {
      metadata: row.metadata,
      branchParticipation: row.branchParticipation,
      branchParticipationMethod: row.branchParticipationMethod,
      branchParticipationObservedAt: row.branchParticipationObservedAt,
    },
  }));
}
