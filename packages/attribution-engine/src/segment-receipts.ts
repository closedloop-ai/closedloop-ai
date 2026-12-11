import { unique } from "./segment-events.ts";
import { documentReceipt, resultObjects } from "./segment-operations.ts";
import { integer, str } from "./transcript-fields.ts";

export function versionedPlanReceipt(value: unknown): string | undefined {
  const documents = [...resultObjects(value)];
  if (documents.some(({ isError, error }) => isError || error)) {
    return;
  }
  const targets = documents.flatMap((document) => {
    const version = integer(document.latestVersion ?? document.version);
    const identity = str(document.id);
    const target = documentReceipt([document]);
    return identity && target && version !== undefined && version > 0
      ? [target]
      : [];
  });
  return unique(targets);
}
