"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type {
  ArtifactCreationFieldValues,
  CreationFieldValue,
} from "./artifact-creation-schema";

type CreationDraftSnapshot = {
  title: string;
  body: string;
  fields: ArtifactCreationFieldValues;
  attachments: readonly string[];
};

export function useCreationDraftDirty({
  open,
  title,
  body,
  fields,
  attachments = [],
  resetVersion = 0,
}: {
  open: boolean;
  title: string;
  body: string;
  fields: ArtifactCreationFieldValues;
  attachments?: readonly string[];
  resetVersion?: number;
}): boolean {
  const [baseline, setBaseline] = useState(() =>
    snapshot(title, body, fields, attachments)
  );
  const wasOpen = useRef(false);
  const previousResetVersion = useRef(resetVersion);

  useLayoutEffect(() => {
    if (
      (open && !wasOpen.current) ||
      resetVersion !== previousResetVersion.current
    ) {
      setBaseline(snapshot(title, body, fields, attachments));
    }
    wasOpen.current = open;
    previousResetVersion.current = resetVersion;
  }, [open, resetVersion, title, body, fields, attachments]);

  return !sameSnapshot(snapshot(title, body, fields, attachments), baseline);
}

function snapshot(
  title: string,
  body: string,
  fields: ArtifactCreationFieldValues,
  attachments: readonly string[]
): CreationDraftSnapshot {
  return {
    title,
    body,
    fields: Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        key,
        Array.isArray(value) ? [...value] : value,
      ])
    ),
    attachments: [...attachments],
  };
}

function sameSnapshot(
  current: CreationDraftSnapshot,
  baseline: CreationDraftSnapshot
): boolean {
  if (
    current.title !== baseline.title ||
    current.body !== baseline.body ||
    !sameValue(current.attachments, baseline.attachments)
  ) {
    return false;
  }
  const keys = new Set([
    ...Object.keys(current.fields),
    ...Object.keys(baseline.fields),
  ]);
  return [...keys].every((key) =>
    sameValue(current.fields[key], baseline.fields[key])
  );
}

function sameValue(
  left: CreationFieldValue | undefined,
  right: CreationFieldValue | undefined
): boolean {
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => item === right[index])
    );
  }
  return (
    (left === "" || left == null ? null : left) ===
    (right === "" || right == null ? null : right)
  );
}
