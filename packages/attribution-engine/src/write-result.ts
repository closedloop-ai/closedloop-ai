import { createHash } from "node:crypto";
import { z } from "zod";
import { compactReceiptRow, receiptClaims } from "./effect-receipts.ts";
import type { EffectIntent } from "./effects.ts";
import {
  type Artifact,
  ArtifactKind,
  artifactKey,
  artifactSlug,
  directObjectNames,
  terms,
} from "./evidence-terms.ts";
import { materialDigest } from "./fingerprints.ts";
import type { ResultRecord } from "./model.ts";
import { resultJson } from "./result-json.ts";
import { resultPayload, returnedPullRequest } from "./tool-evidence.ts";
import { integer, object, str } from "./transcript-fields.ts";

export type ArtifactState = {
  bodyHash?: string;
  identity?: string;
  updatedAt?: string;
  materialHash?: string;
  status?: string;
  version?: number;
  versionId?: string;
};
export type Observed = {
  bodyObjectNames?: string[];
  bodyNames?: string[];
  changed?: boolean;
  conflictingTarget?: boolean;
  createdPull?: boolean;
  deleted?: boolean;
  identity?: string;
  omittedNames?: string[];
  rows: Record<string, unknown>[];
  state: ArtifactState;
  target?: Artifact;
};

export type MutationEvidence = {
  observed: Observed;
  plainNoop: boolean;
  narrativeDigest?: string;
  savedDigest?: string;
};

export function writeObservationKey(
  evidence: MutationEvidence,
  failed: boolean
): string {
  const {
    rows,
    bodyObjectNames: _actions,
    bodyNames: _names,
    omittedNames: _omitted,
    ...observed
  } = evidence.observed;
  return createHash("sha256")
    .update(
      JSON.stringify({
        ...observed,
        claims: [
          ...new Set(rows.map((row) => JSON.stringify(receiptClaims(row)))),
        ],
        failed,
        text: evidence.narrativeDigest,
      })
    )
    .digest("hex");
}

export function mutationEvidence(
  result: ResultRecord,
  intent?: EffectIntent,
  captureMaterial = false
): MutationEvidence {
  const { observed, body } = artifactObservation(result, intent);
  const plain = observed.rows.length === 0;
  return {
    observed,
    plainNoop: plain && noChange.test(result.text.slice(0, 400)),
    savedDigest: captureMaterial ? materialDigest(body) : undefined,
    narrativeDigest: plain
      ? createHash("sha256").update(result.text).digest("hex")
      : undefined,
  };
}

function artifactObservation(
  result: ResultRecord,
  intent: EffectIntent | undefined
): { observed: Observed; body?: string } {
  const data = resultPayload(result);
  const { record, root, rows, shown, stored, savedBody, repeatedKeys } =
    resultViews(result, data);
  const rawSlug = str(record.slug ?? record.identifier);
  const observedTarget = rawSlug ? artifactSlug(rawSlug) : undefined;
  const pr = terms(str(record.url ?? record.html_url) ?? "").artifacts.find(
    (ref) => ref.kind === ArtifactKind.PullRequest
  );
  const declared = observedTarget ?? pr;
  const returned = intent?.pullCreation
    ? returnedPullRequest(
        (str(data.stdout) ?? result.text).replace(outputLabel, ""),
        intent.pullCreation
      )
    : undefined;
  const version = observedVersion(record, root);
  const displayedBody = observedBody(record, version);
  const body = displayedBody ?? savedBody;
  const material =
    body !== undefined &&
    (intent?.submittedNames !== undefined || intent === undefined);
  const observed: Observed = {
    bodyObjectNames: material ? directObjectNames(body) : undefined,
    bodyNames: material ? terms(body).names : undefined,
    changed: changeFlag(record, root),
    conflictingTarget:
      repeatedKeys ||
      disagreesWithSaved(shown, stored, displayedBody, savedBody) ||
      Boolean(
        declared && returned && artifactKey(declared) !== artifactKey(returned)
      ),
    createdPull: Boolean(returned),
    deleted: deletionFlag(rows),
    identity: writeIdentity(record),
    omittedNames: omittedFrom(body, intent?.submittedNames),
    rows,
    state: {
      bodyHash: hashBody(body),
      identity: observedTarget ? writeIdentity(record) : undefined,
      materialHash: materialDigest(body),
      status: str(record.status),
      updatedAt: str(record.updatedAt ?? record.updated_at),
      version: integer(
        version.version ??
          version.number ??
          record.latestVersion ??
          record.version ??
          root.version
      ),
      versionId: str(version.id ?? record.versionId ?? root.versionId),
    },
    target: declared ?? returned,
  };
  return { observed, body };
}

function deletionFlag(rows: Record<string, unknown>[]): boolean | undefined {
  if (rows.some((row) => row.deleted === false)) {
    return false;
  }
  if (rows.some((row) => row.deleted === true)) {
    return true;
  }
}

function resultViews(result: ResultRecord, data: Record<string, unknown>) {
  const visible = structuredResult(result.text);
  const display = str(data.text);
  const wrapped =
    display && display !== result.text ? structuredResult(display) : undefined;
  const saved = result.savedText
    ? structuredResult(result.savedText)
    : undefined;
  const primary = { ...visible.row, ...wrapped?.row, ...data };
  const archived = saved?.row ?? {};
  const primaryRows = resultContainers(primary);
  const storedRows = resultContainers(archived);
  const primaryTarget = targetRecord(primaryRows);
  const stored = targetRecord(storedRows);
  const root = !primaryTarget && stored ? archived : primary;
  const record = primaryTarget ?? stored ?? root;
  const rows = [
    ...new Set([
      record,
      ...primaryRows,
      ...storedRows,
      ...(stored ? [stored] : []),
    ]),
  ]
    .filter((row) => Object.keys(row).length > 0)
    .map(compactReceiptRow);
  return {
    record,
    root,
    rows,
    shown: primaryTarget ?? wrapped?.row ?? visible.row,
    stored,
    savedBody: stored
      ? observedBody(stored, observedVersion(stored, archived))
      : undefined,
    repeatedKeys: Boolean(
      visible.repeatedKeys || wrapped?.repeatedKeys || saved?.repeatedKeys
    ),
  };
}

function structuredResult(text: string) {
  return resultJson(
    text.replace(outputLabel, "").replace(openFence, "").replace(closeFence, "")
  );
}

function resultContainers(
  root: Record<string, unknown>
): Record<string, unknown>[] {
  return [root, object(root.data), object(root.result)];
}

function targetRecord(rows: readonly Record<string, unknown>[]) {
  return rows
    .flatMap((item) => [
      object(item.document),
      object(item.issue),
      object(item.feature),
      item,
    ])
    .find(hasSlug);
}

function hasSlug(row: Record<string, unknown>): boolean {
  return Boolean(str(row.slug ?? row.identifier));
}

function observedVersion(
  row: Record<string, unknown>,
  root: Record<string, unknown>
) {
  return object(row.version ?? root.version ?? row.latestVersion);
}

function observedBody(
  row: Record<string, unknown>,
  version: Record<string, unknown>
): string | undefined {
  return [
    version.content,
    row.versionContent,
    row.latestVersionContent,
    row.content,
  ]
    .map((value) => bodyText.safeParse(value).data)
    .find((value) => value !== undefined);
}

function disagreesWithSaved(
  visible: Record<string, unknown>,
  saved: Record<string, unknown> | undefined,
  body: string | undefined,
  alternateBody: string | undefined
): boolean {
  if (!saved) {
    return false;
  }
  const shown = writeIdentity(visible);
  const stored = writeIdentity(saved);
  const visibleChange = changeFlag(visible, visible);
  const savedChange = changeFlag(saved, saved);
  return (
    Boolean(shown && stored && shown !== stored) ||
    (visibleChange !== undefined &&
      savedChange !== undefined &&
      visibleChange !== savedChange) ||
    (hasSlug(visible) &&
      body !== undefined &&
      alternateBody !== undefined &&
      hashBody(body) !== hashBody(alternateBody))
  );
}

function omittedFrom(
  body: string | undefined,
  submitted: readonly string[] | undefined
): string[] | undefined {
  if (body !== undefined && submitted?.length) {
    const comparable = body.toLowerCase().replace(nonWord, "");
    return submitted.filter(
      (name) => !comparable.includes(name.toLowerCase().replace(nonWord, ""))
    );
  }
}

function changeFlag(
  record: Record<string, unknown>,
  root: Record<string, unknown>
): boolean | undefined {
  const values = [
    record.changed,
    root.changed,
    record.statusMutation,
    root.statusMutation,
  ];
  if (values.includes(false)) {
    return false;
  }
  if (values.includes(true)) {
    return true;
  }
}

export function writeIdentity(
  data: Record<string, unknown>
): string | undefined {
  const value = str(
    data.documentId ??
      data.document_id ??
      data.issueId ??
      data.issue_id ??
      data.featureId ??
      data.feature_id ??
      data.id
  );
  return value && uuid.test(value) ? value.toLowerCase() : undefined;
}

export function hashBody(value: string | undefined): string | undefined {
  return value
    ? createHash("sha256")
        .update(value.replace(space, " ").trim())
        .digest("hex")
    : undefined;
}

const noChange =
  /\b(?:no changes|unchanged|already up.to.date|already exists|nothing to commit|dry.run)\b/i;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const space = /\s+/gu;
const bodyText = z.string();
const nonWord = /[^\p{L}\p{N}]/gu;
const outputLabel = /^\s*Output:\s*\r?\n/i;
const openFence = /^\s*```(?:json)?\s*/i;
const closeFence = /\s*```\s*$/;
