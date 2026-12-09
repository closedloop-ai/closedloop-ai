import { LEGACY_VIEW_STATE_REVISION } from "./view-state-codec";


export const VIEW_REVISION_PARAM = "viewRev";

const VIEW_REVISION_PATTERN = /^\d+$/;

export type UrlViewRevisionSpec = {
  current: number;
  migrate: (params: URLSearchParams, from: number) => void;
};

export function readLinkedViewRevision(
  params: Pick<URLSearchParams, "getAll">
): number | null {
  const stated = params.getAll(VIEW_REVISION_PARAM);
  const raw = stated.at(0);
  if (raw === undefined) {
    return LEGACY_VIEW_STATE_REVISION;
  }
  if (stated.length > 1) {
    return null;
  }
  if (!VIEW_REVISION_PATTERN.test(raw)) {
    return null;
  }
  const revision = Number(raw);
  return Number.isSafeInteger(revision) ? revision : null;
}

export function applyLinkedViewRevision(
  params: URLSearchParams,
  spec: UrlViewRevisionSpec
): LinkedViewOutcome {
  const stated = readLinkedViewRevision(params);
  if (stated === null) {
    return LinkedViewOutcome.Refused;
  }
  if (stated > spec.current) {
    return LinkedViewOutcome.Newer;
  }
  if (stated === spec.current) {
    return LinkedViewOutcome.Current;
  }
  const snapshot = params.toString();
  try {
    spec.migrate(params, stated);
  } catch {
    restoreSearchParams(params, snapshot);
    return LinkedViewOutcome.Refused;
  }
  writeViewRevisionParam(params, spec.current);
  return LinkedViewOutcome.Current;
}

export function writeViewRevisionParam(
  params: URLSearchParams,
  revision: number
): void {
  params.delete(VIEW_REVISION_PARAM);
  if (revision !== LEGACY_VIEW_STATE_REVISION) {
    params.set(VIEW_REVISION_PARAM, String(revision));
  }
}

function restoreSearchParams(
  params: URLSearchParams,
  snapshot: string
): void {
  for (const key of [...new Set(params.keys())]) {
    params.delete(key);
  }
  for (const [key, value] of new URLSearchParams(snapshot)) {
    params.append(key, value);
  }
}

export const LinkedViewOutcome = {
  Current: "current",
  Newer: "newer",
  Refused: "refused",
} as const;
export type LinkedViewOutcome =
  (typeof LinkedViewOutcome)[keyof typeof LinkedViewOutcome];
