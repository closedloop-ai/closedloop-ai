import { type TransactionClient, withDb } from "@repo/database";
import { z } from "zod";
import { writeOrganizationSettingsKey } from "@/lib/organization-settings-write";
import type { OrganizationWriteOutcome } from "@/lib/organization-write-receipt";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

const organizationRunGateSchema = z
  .object({
    inFlightUntil: z.number().int().min(0),
    cooldownUntil: z.number().int().min(0),
  })
  .strict();

export type OrganizationRunGateDefinition = {
  settingsKey: string;
  lockName: string;
  leaseMs: number;
  cooldownMs: number;
  writeSubject: string;
};

export type OrganizationRunClaim =
  | { claimed: true }
  | {
      claimed: false;
      settings: Record<string, unknown>;
      blockedUntil: number;
    };

const settingsObjectSchema = z.record(z.string(), z.unknown());

export function isOrganizationRunInFlight(
  settings: Record<string, unknown>,
  definition: OrganizationRunGateDefinition,
  nowMs: number = Date.now()
): boolean {
  const gate = organizationRunGateSchema.safeParse(
    settings[definition.settingsKey]
  );
  return gate.success && gate.data.inFlightUntil > nowMs;
}

export function claimOrganizationRun(
  organizationId: string,
  definition: OrganizationRunGateDefinition,
  options: {
    bypassCooldown?: boolean;
    now?: Date;
    recordClaim?: RecordWriteInTransaction<OrganizationWriteOutcome>;
  } = {}
): Promise<OrganizationRunClaim> {
  return withDb.tx(async (tx) => {
    await lockOrganizationRunGate(tx, organizationId, definition.lockName);
    const organization = await tx.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    const settings = settingsObjectSchema.parse(organization?.settings ?? {});
    const now = options.now?.getTime() ?? Date.now();
    const gate = organizationRunGateSchema.safeParse(
      settings[definition.settingsKey]
    );
    const blockedUntil = gate.success
      ? Math.max(
          gate.data.inFlightUntil,
          options.bypassCooldown ? 0 : gate.data.cooldownUntil
        )
      : 0;
    if (blockedUntil > now) {
      return { claimed: false, settings, blockedUntil };
    }
    await writeOrganizationSettingsKey(
      organizationId,
      definition.settingsKey,
      {
        inFlightUntil: now + definition.leaseMs,
        cooldownUntil: now + definition.cooldownMs,
      },
      definition.writeSubject
    );
    await options.recordClaim?.(tx, { changed: true });
    return { claimed: true };
  });
}

export async function releaseOrganizationRun(
  organizationId: string,
  definition: OrganizationRunGateDefinition,
  options: { now?: Date } = {}
): Promise<void> {
  await withDb.tx(async (tx) => {
    await lockOrganizationRunGate(tx, organizationId, definition.lockName);
    const now = options.now?.getTime() ?? Date.now();
    await writeOrganizationSettingsKey(
      organizationId,
      definition.settingsKey,
      {
        inFlightUntil: 0,
        cooldownUntil: now + definition.cooldownMs,
      },
      definition.writeSubject
    );
  });
}

async function lockOrganizationRunGate(
  tx: TransactionClient,
  organizationId: string,
  lockName: string
): Promise<void> {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(
      hashtext(${organizationId}),
      hashtext(${lockName})
    )
  `;
}
