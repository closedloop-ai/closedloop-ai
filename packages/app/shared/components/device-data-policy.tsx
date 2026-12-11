"use client";

import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { cn } from "@repo/design-system/lib/utils";
import { DataSyncPolicySummary } from "./data-sync-policy-summary";
import {
  type AutoExcludedDirectory,
  type DirectoryScopeEntry,
  DirectoryScopeList,
  type DirectoryScopeListCopy,
} from "./directory-scope-list";
import {
  POLICY_STATUS,
  PolicyStatusIndicator,
} from "./policy-status-indicator";

export type DeviceReportedDataPolicy = {
  level: DataSyncLevel;
  directoryCount?: number;
  scope?: {
    entries: readonly DirectoryScopeEntry[];
    includedIds: readonly string[];
    autoExcluded?: readonly AutoExcludedDirectory[];
  };
};

export type DeviceDataPolicyCopy = {
  reported: string;
  unreported: string;
  directoryScope: string;
  appliesTo: string;
  scopeReadOnlyReason: string;
  scopeList: DirectoryScopeListCopy;
};

export type DeviceDataPolicyProps = {
  machineName: string;
  orgName?: string;
  policy: DeviceReportedDataPolicy | null;
  copy: DeviceDataPolicyCopy;
  className?: string;
};

export function DeviceDataPolicy({
  machineName,
  orgName,
  policy,
  copy,
  className,
}: DeviceDataPolicyProps) {
  if (policy === null) {
    return (
      <div
        className={cn("flex flex-col gap-2", className)}
        data-device-data-policy="unreported"
      >
        <PolicyStatusIndicator
          detail={machineName}
          label={copy.unreported}
          status={POLICY_STATUS.UNAVAILABLE}
        />
      </div>
    );
  }

  return (
    <div
      className={cn("flex flex-col gap-3", className)}
      data-device-data-policy="reported"
    >
      <PolicyStatusIndicator
        label={copy.reported}
        status={POLICY_STATUS.ACTIVE}
      />
      <DataSyncPolicySummary
        appliesTo={{ label: copy.appliesTo, machineName, orgName }}
        directoryScope={
          policy.directoryCount === undefined
            ? undefined
            : { count: policy.directoryCount, label: copy.directoryScope }
        }
        level={policy.level}
      />
      {policy.scope ? (
        <DirectoryScopeList
          autoExcluded={policy.scope.autoExcluded}
          copy={copy.scopeList}
          entries={policy.scope.entries}
          includedIds={policy.scope.includedIds}
          readOnlyReason={copy.scopeReadOnlyReason}
        />
      ) : null}
    </div>
  );
}
