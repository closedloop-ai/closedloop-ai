import type { RegisterComputeTargetInput } from "@repo/api/src/types/compute-target";
import {
  type Result as DomainResult,
  Result,
} from "@repo/api/src/types/result";
import type { TransactionClient } from "@repo/database";
import { recordOnboardingGatewayTarget } from "@/app/desktop/onboarding-attempt/service";
import type { ComputeTargetRecord } from "./compute-target-record";
import {
  MACHINE_IDENTITY_KEY,
  MACHINE_IDENTITY_STORAGE_VERSION,
  readMachineIdentity,
  type StoredMachineIdentity,
  withMachineIdentity,
} from "./machine-identity";
import {
  buildCapabilitiesPayload,
  gatewayIdUpdate,
  hasReassignedGateway,
  releaseCloudSentinelBinding,
} from "./register-target-parts";
import {
  hasRegistrationGatewayProof,
  type RegistrationCredential,
  readRegistrationSessionGateway,
} from "./registration-gateway-proof";

type OwnerScope = { organizationId: string; userId: string };
type DeviceIdentity = {
  id: string;
  machineName: string;
  capabilities: unknown;
  gatewayId: string | null;
};

export type ComputeTargetGatewayConflict = "gateway_conflict";
type RegistrationResult<T> = DomainResult<T, ComputeTargetGatewayConflict>;

/** Serialize against other writes to the owner's gateway and unique-name bindings. */
function lockRegistration(tx: TransactionClient, userId: string) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`compute-target-registration:${userId}`}, 0::bigint))`;
}

/** Resolve and refresh a registering Desktop without losing its target or history. */
export async function registerTargetInTransaction(
  tx: TransactionClient,
  scope: OwnerScope,
  payload: RegisterComputeTargetInput,
  credential?: RegistrationCredential
): Promise<RegistrationResult<ComputeTargetRecord>> {
  await lockRegistration(tx, scope.userId);
  const now = new Date();
  const deviceScope = { ...scope, isCloudSentinel: false } as const;
  const { exact, claimantGateway } = await exactRegistrationTarget(
    tx,
    deviceScope,
    payload.gatewayId,
    credential?.desktopSessionId,
    now
  );
  if (exact) {
    const identity = readMachineIdentity(exact.capabilities);
    const digest =
      payload.machineIdentityDigest === identity?.digest
        ? undefined
        : await verifiedRegistrationDigest(scope, payload, credential, now);
    const registration = await exactRegistration(
      tx,
      scope.userId,
      exact,
      identity,
      payload.machineName,
      digest
    );
    const { machineName } = registration;
    if (machineName !== exact.machineName) {
      await releaseCloudSentinelBinding(tx, scope.userId, { machineName });
    }
    return Result.ok(
      await tx.computeTarget.update({
        where: { id: exact.id },
        data: {
          ...registrationFields(payload, now, registration.nextIdentity),
          machineName,
        },
      })
    );
  }

  if (
    payload.gatewayId &&
    (await hasForeignGateway(tx, scope, payload.gatewayId))
  ) {
    return Result.err("gateway_conflict");
  }
  const digest = await verifiedRegistrationDigest(
    scope,
    payload,
    credential,
    now
  );

  const named = await tx.computeTarget.findFirst({
    where: { ...deviceScope, machineName: payload.machineName },
    select: DEVICE_IDENTITY_SELECT,
  });
  const match = await findDigestMatch(
    tx,
    deviceScope,
    payload.machineName,
    named,
    digest
  );
  if (match?.kind === "unique") {
    await releaseCloudSentinelBinding(tx, scope.userId, payload);
    const identity = readMachineIdentity(match.row.capabilities);
    const target = await updateRegisteredBinding(
      tx,
      match.row,
      payload,
      now,
      identity
    );
    await moveOnboardingBinding(
      scope,
      payload.gatewayId,
      named?.id,
      target.id,
      now
    );
    return Result.ok(target);
  }
  const comparableDigest = match?.kind === "ambiguous" ? undefined : digest;
  if (
    !comparableDigest &&
    claimantGateway &&
    (await hasReassignedGateway(tx, scope, claimantGateway))
  ) {
    return Result.err("gateway_conflict");
  }
  const existingIdentity = readMachineIdentity(named?.capabilities);
  if (named && existingIdentity) {
    if (comparableDigest) {
      return splitTarget(tx, scope, payload, now, comparableDigest, named.id);
    }
    return Result.ok(
      await refreshWithoutRebinding(
        tx,
        scope,
        named,
        payload,
        now,
        existingIdentity,
        credential
      )
    );
  }

  const nextIdentity = comparableDigest
    ? { digest: comparableDigest }
    : undefined;
  await releaseCloudSentinelBinding(tx, scope.userId, payload);
  if (named) {
    return Result.ok(
      await updateRegisteredBinding(tx, named, payload, now, nextIdentity)
    );
  }
  return Result.ok(
    await tx.computeTarget.create({
      data: {
        ...scope,
        machineName: payload.machineName,
        ...registrationFields(payload, now, nextIdentity),
        ...gatewayIdUpdate(payload.gatewayId),
      },
    })
  );
}

async function exactRegistrationTarget(
  tx: TransactionClient,
  scope: OwnerScope & { isCloudSentinel: false },
  suppliedGateway: string | null | undefined,
  desktopSessionId: string | undefined,
  now: Date
): Promise<{ exact: DeviceIdentity | null; claimantGateway: string | null }> {
  const sessionGateway =
    suppliedGateway === null && desktopSessionId
      ? await readRegistrationSessionGateway(scope, desktopSessionId, now)
      : null;
  const claimantGateway = suppliedGateway ?? sessionGateway;
  if (!claimantGateway) {
    return { exact: null, claimantGateway };
  }
  const target = await tx.computeTarget.findFirst({
    where: { ...scope, gatewayId: claimantGateway },
    select: DEVICE_IDENTITY_SELECT,
  });
  return {
    exact:
      sessionGateway && !readMachineIdentity(target?.capabilities)
        ? null
        : target,
    claimantGateway,
  };
}

async function exactRegistration(
  tx: TransactionClient,
  userId: string,
  target: DeviceIdentity,
  identity: StoredMachineIdentity | undefined,
  reportedName: string,
  digest = identity?.digest
) {
  if (!digest) {
    return { machineName: reportedName, nextIdentity: undefined };
  }
  const reportsOriginal = identity?.reportedNameAtSplit === reportedName;
  const numbered =
    identity?.sharedBinding &&
    !reportsOriginal &&
    reportedName !== target.machineName &&
    (await tx.computeTarget.findFirst({
      where: { userId, machineName: reportedName, isCloudSentinel: false },
      select: { id: true },
    }));
  const proposedName = numbered
    ? await nextNumberedName(tx, userId, reportedName, target.id)
    : reportedName;
  const machineName = reportsOriginal ? target.machineName : proposedName;
  const reportedNameAtSplit =
    reportsOriginal || numbered ? reportedName : undefined;
  if (
    digest === identity?.digest &&
    reportedNameAtSplit === identity.reportedNameAtSplit
  ) {
    return { machineName, nextIdentity: identity };
  }
  const { reportedNameAtSplit: _previousName, ...previous } = identity ?? {};
  return {
    machineName,
    nextIdentity: {
      ...previous,
      digest,
      ...(reportedNameAtSplit ? { reportedNameAtSplit } : {}),
    },
  };
}

function registrationFields(
  payload: RegisterComputeTargetInput,
  now: Date,
  identity: StoredMachineIdentity | undefined
) {
  return {
    platform: payload.platform,
    capabilities: withMachineIdentity(
      buildCapabilitiesPayload(payload),
      identity
    ),
    supportedOperations: payload.supportedOperations,
    isOnline: true,
    lastSeenAt: now,
  };
}

function updateRegisteredBinding(
  tx: TransactionClient,
  target: DeviceIdentity,
  payload: RegisterComputeTargetInput,
  now: Date,
  identity: StoredMachineIdentity | undefined
) {
  const nextIdentity = retireSplitGateway(target, payload.gatewayId, identity);
  return tx.computeTarget.update({
    where: { id: target.id },
    data: {
      ...registrationFields(payload, now, nextIdentity),
      ...gatewayIdUpdate(payload.gatewayId),
    },
  });
}

/** Preserve each rotated split binding; the initial shared gateway has its own record. */
function retireSplitGateway(
  target: DeviceIdentity,
  incomingGatewayId: RegisterComputeTargetInput["gatewayId"],
  identity: StoredMachineIdentity | undefined
): StoredMachineIdentity | undefined {
  const previousGatewayId = target.gatewayId;
  if (
    !(identity?.sharedBinding && incomingGatewayId && previousGatewayId) ||
    previousGatewayId === incomingGatewayId ||
    previousGatewayId === identity.sharedBinding.gatewayId ||
    identity.retiredGatewayIds?.includes(previousGatewayId)
  ) {
    return identity;
  }

  return {
    ...identity,
    retiredGatewayIds: [
      ...(identity.retiredGatewayIds ?? []),
      previousGatewayId,
    ],
  };
}

async function refreshWithoutRebinding(
  tx: TransactionClient,
  scope: OwnerScope,
  target: DeviceIdentity,
  payload: RegisterComputeTargetInput,
  now: Date,
  identity: StoredMachineIdentity,
  credential: RegistrationCredential | undefined
) {
  const updated = await tx.computeTarget.update({
    where: { id: target.id },
    data: registrationFields(payload, now, identity),
  });
  if (
    payload.gatewayId &&
    (await hasRegistrationGatewayProof(
      scope,
      payload.gatewayId,
      credential,
      now
    ))
  ) {
    await recordOnboardingGatewayTarget({
      ...scope,
      gatewayId: payload.gatewayId,
      computeTargetId: updated.id,
      now,
    });
  }
  return updated;
}

async function splitTarget(
  tx: TransactionClient,
  scope: OwnerScope,
  payload: RegisterComputeTargetInput,
  now: Date,
  digest: string,
  sharedTargetId: string
): Promise<RegistrationResult<ComputeTargetRecord>> {
  const machineName = await nextNumberedName(
    tx,
    scope.userId,
    payload.machineName
  );
  await releaseCloudSentinelBinding(tx, scope.userId, payload);
  const split = await tx.computeTarget.create({
    data: {
      ...scope,
      machineName,
      ...gatewayIdUpdate(payload.gatewayId),
      ...registrationFields(payload, now, {
        digest,
        reportedNameAtSplit: payload.machineName,
        ...(payload.gatewayId
          ? {
              sharedBinding: {
                targetId: sharedTargetId,
                gatewayId: payload.gatewayId,
              },
            }
          : {}),
      }),
    },
  });
  await moveOnboardingBinding(
    scope,
    payload.gatewayId,
    sharedTargetId,
    split.id,
    now
  );
  return Result.ok(split);
}

/** ISS-14948, Daveth, Dec 2 at 12:01 and about 6:33 PM CST. */
async function nextNumberedName(
  tx: TransactionClient,
  userId: string,
  reportedName: string,
  currentTargetId?: string
): Promise<string> {
  // Match the user-wide unique key while the caller holds its owner lock.
  const prefix = `${reportedName} (`;
  const occupied = await tx.computeTarget.findMany({
    where: {
      userId,
      machineName: { startsWith: prefix },
      ...(currentTargetId ? { id: { not: currentTargetId } } : {}),
    },
    select: { machineName: true },
  });
  const names = new Set(occupied.map(({ machineName }) => machineName));
  let number = 2;
  while (names.has(`${prefix}${number})`)) {
    number += 1;
  }
  return `${prefix}${number})`;
}

async function moveOnboardingBinding(
  scope: OwnerScope,
  gatewayId: string | null | undefined,
  previousSharedTargetId: string | undefined,
  computeTargetId: string,
  now: Date
): Promise<void> {
  if (
    gatewayId &&
    previousSharedTargetId &&
    previousSharedTargetId !== computeTargetId
  ) {
    await recordOnboardingGatewayTarget({
      ...scope,
      gatewayId,
      previousSharedTargetId,
      computeTargetId,
      now,
    });
  }
}

async function verifiedRegistrationDigest(
  scope: OwnerScope,
  payload: RegisterComputeTargetInput,
  credential: RegistrationCredential | undefined,
  now: Date
): Promise<string | undefined> {
  if (
    payload.machineIdentityDigest &&
    payload.gatewayId &&
    (await hasRegistrationGatewayProof(
      scope,
      payload.gatewayId,
      credential,
      now
    ))
  ) {
    return payload.machineIdentityDigest;
  }
  return undefined;
}

async function findDigestMatch(
  tx: TransactionClient,
  scope: OwnerScope & { isCloudSentinel: false },
  reportedName: string,
  named: DeviceIdentity | null,
  digest: string | undefined
): Promise<
  { kind: "unique"; row: DeviceIdentity } | { kind: "ambiguous" } | null
> {
  if (!digest) {
    return null;
  }
  const aliases = await tx.computeTarget.findMany({
    where: {
      ...scope,
      AND: [
        {
          capabilities: {
            path: [MACHINE_IDENTITY_KEY, "version"],
            equals: MACHINE_IDENTITY_STORAGE_VERSION,
          },
        },
        {
          capabilities: {
            path: [MACHINE_IDENTITY_KEY, "digest"],
            equals: digest,
          },
        },
        {
          capabilities: {
            path: [MACHINE_IDENTITY_KEY, "reportedNameAtSplit"],
            equals: reportedName,
          },
        },
      ],
      ...(named ? { id: { not: named.id } } : {}),
    },
    select: DEVICE_IDENTITY_SELECT,
  });
  const candidates: DeviceIdentity[] = aliases.filter(
    (row) => readMachineIdentity(row.capabilities)?.digest === digest
  );
  if (named && readMachineIdentity(named.capabilities)?.digest === digest) {
    candidates.push(named);
  }
  if (candidates.length > 1) {
    return { kind: "ambiguous" };
  }
  const [row] = candidates;
  return row ? { kind: "unique", row } : null;
}

async function hasForeignGateway(
  tx: TransactionClient,
  scope: OwnerScope,
  gatewayId: string
): Promise<boolean> {
  return Boolean(
    await tx.computeTarget.findFirst({
      where: {
        gatewayId,
        OR: [
          { organizationId: { not: scope.organizationId } },
          { userId: { not: scope.userId } },
        ],
      },
      select: { id: true },
    })
  );
}

const DEVICE_IDENTITY_SELECT = {
  id: true,
  gatewayId: true,
  capabilities: true,
  machineName: true,
} as const;
