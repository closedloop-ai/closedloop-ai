import { sessionLinkFactsStoredValue } from "@/app/branches/stored-values/branch-session-link-facts";
import { lastActivityStoredValue } from "@/app/branches/stored-values/last-activity";
import { pullRequestAndChangesStoredValue } from "@/app/branches/stored-values/pull-request-and-changes";
import { repositoryAuthorityStoredValue } from "@/app/branches/stored-values/repository-authority";
import { verifiedPublicationStoredValue } from "@/app/branches/stored-values/verified-publication";
import type { StoredValue, StoredValueKey } from "./stored-value-types";

export const STORED_VALUES: readonly StoredValue[] = [
  sessionLinkFactsStoredValue,
  verifiedPublicationStoredValue,
  repositoryAuthorityStoredValue,
  pullRequestAndChangesStoredValue,
  lastActivityStoredValue,
];

export function registeredStoredValueKeys(): StoredValueKey[] {
  return STORED_VALUES.map((value) => value.key);
}
