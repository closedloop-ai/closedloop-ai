"use client";

import {
  DataSyncLevel,
  RECOMMENDED_DATA_SYNC_LEVEL,
} from "@repo/api/src/types/data-sync-level";
import { Button } from "@repo/design-system/components/ui/button";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { DataSyncLevelPicker } from "../../shared/components/data-sync-level-picker";
import {
  SYNC_CONSENT_DESCRIPTION,
  SYNC_CONSENT_HEADING,
  SYNC_LEVEL_GROUP_LABEL,
} from "../../shared/lib/data-sync-copy";

export type SyncConsentLevel =
  | typeof DataSyncLevel.Full
  | typeof DataSyncLevel.Metadata
  | typeof DataSyncLevel.Off;

/**
 * @deprecated Legacy alias for {@link SyncConsentLevel}, kept so existing
 * importers keep compiling during the FEA-4055 consolidation. NOTE the value set
 * changed: the old `SyncObservabilityTier` used `local`; the canonical
 * `DataSyncLevel` uses `off`. Prefer {@link SyncConsentLevel}.
 */
export type SyncTier = SyncConsentLevel;

/**
 * @deprecated Legacy alias for {@link RECOMMENDED_DATA_SYNC_LEVEL}, kept so
 * existing importers keep compiling.
 */
export const DEFAULT_SYNC_TIER: SyncConsentLevel = RECOMMENDED_DATA_SYNC_LEVEL;

export const SYNC_CONSENT_LEVELS: readonly SyncConsentLevel[] = [
  DataSyncLevel.Off,
  DataSyncLevel.Metadata,
  DataSyncLevel.Full,
];

type SyncConsentProps = {
  onConfirm: (level: SyncConsentLevel) => void;
  defaultLevel?: SyncConsentLevel | null;
  confirming?: boolean;
  headingId?: string;
};

export function SyncConsent({
  onConfirm,
  defaultLevel = null,
  confirming = false,
  headingId,
}: SyncConsentProps) {
  const [selected, setSelected] = useState<SyncConsentLevel | null>(
    defaultLevel
  );

  return (
    <div className="mx-auto flex w-full max-w-[440px] flex-col text-center">
      <h1 className="font-semibold text-2xl tracking-tight" id={headingId}>
        {SYNC_CONSENT_HEADING}
      </h1>
      <p className="mx-auto mt-2 max-w-[400px] text-pretty text-muted-foreground text-sm leading-relaxed">
        {SYNC_CONSENT_DESCRIPTION}
      </p>

      <DataSyncLevelPicker
        className="mt-5"
        disabled={confirming}
        label={SYNC_LEVEL_GROUP_LABEL}
        levels={SYNC_CONSENT_LEVELS}
        onSelect={setSelected}
        selected={selected}
      />

      <Button
        aria-busy={confirming}
        className="mt-5 w-full"
        disabled={confirming || selected === null}
        onClick={() => {
          if (selected !== null) {
            onConfirm(selected);
          }
        }}
        size="lg"
        type="button"
      >
        {confirming ? <Loader2 className="animate-spin" /> : null}
        Continue
      </Button>
    </div>
  );
}
