import { log } from "@repo/observability/log";
import type pg from "pg";
import { errorCode } from "../storage/error-code";
import { createOwnerSlots, type OwnerSlots } from "./owner-slots";
import { createOwnerTargets, ecsTaskAddress } from "./owner-targets";
import { DocSyncSpikeArm, type DocSyncSpikeConfig } from "./spike-env";

export function ownerSlotsFor(
  spike: DocSyncSpikeConfig,
  pool: pg.Pool,
  port: number
): OwnerSlots | undefined {
  if (spike.arm !== DocSyncSpikeArm.OptionB2) {
    return;
  }
  const { ownerRouting } = spike;
  return createOwnerSlots({
    pool,
    slotCount: ownerRouting.targetGroupArns.length,
    targets: createOwnerTargets(ownerRouting, {
      address: () =>
        ecsTaskAddress(port, {
          metadataUri: process.env.ECS_CONTAINER_METADATA_URI_V4,
        }),
    }),
  });
}

export function claimOwnerSlot(slots: OwnerSlots): void {
  slots.claim().then(
    (slot) => {
      log.info("Doc sync owner slot claimed", {
        event: OWNER_SLOT_CLAIMED_EVENT,
        slot,
      });
    },
    (error: unknown) => {
      log.error("Doc sync owner slot claim failed", {
        event: OWNER_SLOT_CLAIM_FAILED_EVENT,
        code: errorCode(error),
      });
    }
  );
}

export const OWNER_SLOT_CLAIMED_EVENT = "doc_sync.owner_slot_claimed";
export const OWNER_SLOT_CLAIM_FAILED_EVENT = "doc_sync.owner_slot_claim_failed";
