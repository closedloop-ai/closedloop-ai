import { z } from "zod";
import { artifactSlug } from "./evidence-terms.ts";
import { str } from "./transcript-fields.ts";

type Fields = Record<string, unknown>;

export const ReceiptVerdict = {
  Absent: "absent",
  Committed: "committed",
  Conflict: "conflict",
  Noop: "no_op",
  Unverified: "unverified",
} as const;

type ReceiptVerdict = (typeof ReceiptVerdict)[keyof typeof ReceiptVerdict];

type Claims = {
  targets: unknown[];
  operations: unknown[];
  kinds: unknown[];
};

export function effectClaims(row: Fields): Claims | undefined {
  const claims = pickClaims(row, "id");
  if (
    claims.targets.length ||
    claims.operations.length ||
    claims.kinds.length
  ) {
    return claims;
  }
}

export function checkReceipt(
  tool: string,
  rows: readonly Fields[],
  request: Claims | undefined,
  failed: boolean,
  kind = operationKind(tool)
): ReceiptVerdict {
  if (!kind) {
    return ReceiptVerdict.Absent;
  }
  const inline = rows
    .map((row) => row.operationReceipt ?? row.operation_receipt)
    .filter((value) => value !== undefined);
  const receipts = receiptList.safeParse(inline).data;
  if (
    !receipts ||
    receipts.some((row) => !pickClaims(row, "targetSlug").operations.length)
  ) {
    return ReceiptVerdict.Unverified;
  }
  const outcomes = [
    ...new Set(
      [...rows, ...receipts]
        .map((row) => row.outcome)
        .filter((value) => value !== undefined)
    ),
  ];
  const target = rows.find((row) => str(row.slug ?? row.identifier));
  const aliases = artifactAliases(target);
  const claims = [
    ...(request ? [request] : []),
    ...rows.map((row) =>
      pickClaims(row, str(row.slug ?? row.identifier) ? "id" : undefined)
    ),
    ...receipts.map((row) => pickClaims(row, "targetSlug")),
  ];
  if (
    outcomes.length > 1 ||
    !agree(
      claims.flatMap((row) => row.targets),
      (value) => aliases.get(key(value)) ?? key(value)
    ) ||
    !agree(
      claims.flatMap((row) => row.operations),
      bareOperation
    ) ||
    !agree([kind, ...claims.flatMap((row) => row.kinds)], key)
  ) {
    return ReceiptVerdict.Conflict;
  }
  return classifyReceipt(rows, receipts, outcomes[0], failed);
}

export function operationKind(tool: string): string | undefined {
  const key = tool.split("__").at(-1)?.replace(separators, "").toLowerCase();
  return key ? mutationKinds.get(key) : undefined;
}

export function receiptClaims(row: Fields) {
  const receipt = receiptList.safeParse([
    row.operationReceipt ?? row.operation_receipt,
  ]).data?.[0];
  return {
    outcome: row.outcome,
    receipt: receipt && {
      claims: pickClaims(receipt, "targetSlug"),
      outcome: receipt.outcome,
      changedFields: receipt.changedFields,
    },
    target: str(row.slug ?? row.identifier)
      ? pickClaims(row, "id")
      : pickClaims(row),
  };
}

export function compactReceiptRow(row: Fields): Fields {
  const compact = selectFields(row, observationFields);
  const raw = row.operationReceipt ?? row.operation_receipt;
  if (raw !== undefined) {
    const receipt = receiptList.safeParse([raw]).data?.[0];
    compact.operationReceipt = receipt
      ? selectFields(receipt, receiptFields)
      : true;
  }
  return compact;
}

function selectFields(row: Fields, fields: readonly string[]): Fields {
  return Object.fromEntries(
    fields.flatMap((field) => {
      const value = row[field];
      return value === undefined ? [] : [[field, value]];
    })
  );
}

function classifyReceipt(
  rows: readonly Fields[],
  receipts: readonly Fields[],
  outcome: unknown,
  failed: boolean
): ReceiptVerdict {
  const reportedNegative = [...rows, ...receipts].some(
    (row) =>
      row.success === false ||
      row.changed === false ||
      row.noOp === true ||
      row.noop === true ||
      Boolean(row.error)
  );
  if (outcome === "committed") {
    if (failed || reportedNegative) {
      return ReceiptVerdict.Conflict;
    }
    if (
      receipts.some((row) => emptyList.safeParse(row.changedFields).success)
    ) {
      return ReceiptVerdict.Noop;
    }
    return receipts.length ? ReceiptVerdict.Committed : ReceiptVerdict.Absent;
  }
  if (outcome === "noOp" || outcome === "rejected" || outcome === "failed") {
    return ReceiptVerdict.Noop;
  }
  if (receipts.length || outcome !== undefined) {
    return ReceiptVerdict.Unverified;
  }
  return ReceiptVerdict.Absent;
}

function artifactAliases(target: Fields | undefined): Map<string, string> {
  const aliases = new Map<string, string>();
  const identity = str(target?.id);
  const slug = str(target?.slug ?? target?.identifier);
  if (identity && slug && !artifactSlug(identity) && artifactSlug(slug)) {
    aliases.set(key(slug), key(identity));
  }
  return aliases;
}

function pickClaims(row: Fields, idField?: "id" | "targetSlug"): Claims {
  const receipt = idField === "targetSlug";
  return {
    targets: read(row, [
      ...targetFields,
      ...(idField === "id" ? ["id"] : []),
      "slug",
      "identifier",
    ]),
    operations: read(
      row,
      receipt ? [...operationFields, "id"] : operationFields
    ),
    kinds: read(row, kindFields),
  };
}

function read(row: Fields, fields: readonly string[]): unknown[] {
  return fields
    .map((field) => row[field])
    .filter((value) => value !== undefined && value !== null && value !== "");
}

function agree(
  values: readonly unknown[],
  normalize: (value: string) => string
): boolean {
  const strings = claimStrings.safeParse(values).data;
  return strings !== undefined && new Set(strings.map(normalize)).size <= 1;
}

function key(value: string): string {
  return value.toLowerCase();
}

function bareOperation(value: string): string {
  return value.startsWith("clop_") ? value.slice(5) : value;
}

const targetFields = [
  "artifactId",
  "artifact_id",
  "createdArtifactId",
  "created_artifact_id",
  "documentId",
  "document_id",
  "documentSlug",
  "document_slug",
  "featureId",
  "feature_id",
  "issueId",
  "issue_id",
  "targetArtifactId",
  "target_artifact_id",
  "targetSlug",
  "target_slug",
];
const operationFields = [
  "operationId",
  "operation_id",
  "receiptId",
  "receipt_id",
];
const kindFields = ["operationKind", "operation_kind", "operation"];
const observationFields = [
  ...new Set([
    ...targetFields,
    ...operationFields,
    ...kindFields,
    "id",
    "slug",
    "identifier",
    "outcome",
    "success",
    "changed",
    "deleted",
    "noOp",
    "noop",
    "error",
  ]),
];
const receiptFields = [...observationFields, "changedFields"];
const mutationKinds = new Map([
  ["createdocument", "create"],
  ["createissue", "create"],
  ["createfeature", "create"],
  ["createticket", "create"],
  ["createdocumentversion", "createVersion"],
  ["savedocumentversion", "createVersion"],
  ["updatedocumentversion", "createVersion"],
  ["updatedocument", "updateFields"],
  ["updatedocumentfields", "updateFields"],
  ["deletedocument", "delete"],
  ["deleteissue", "delete"],
  ["deletefeature", "delete"],
  ["deleteticket", "delete"],
  ["updateissue", "updateFields"],
  ["updatefeature", "updateFields"],
  ["updateticket", "updateFields"],
]);
const separators = /[-_]/g;
const claimStrings = z.array(z.string());
const receiptList = z.array(z.looseObject({ outcome: z.string() }));
const emptyList = z.tuple([]);
