import { randomUUID } from "node:crypto";
import type { Client } from "pg";

export type SessionDetailSeed = {
  organizationId: string;
  computeTargetId: string;
};

export async function seedSessionDetailParents(
  client: Client,
  label: string
): Promise<SessionDetailSeed> {
  const organizationId = randomUUID();
  const userId = randomUUID();
  const computeTargetId = randomUUID();

  await client.query(
    `INSERT INTO organizations (id, clerk_id, name, slug, created_at, updated_at)
     VALUES ($1, $2, $3, $4, now(), now())`,
    [
      organizationId,
      `clerk_${organizationId}`,
      label,
      `${label}-${organizationId}`,
    ]
  );
  await client.query(
    `INSERT INTO users (id, clerk_id, organization_id, email, updated_at)
     VALUES ($1, $2, $3, $4, now())`,
    [userId, `clerk_${userId}`, organizationId, `${userId}@example.test`]
  );
  await client.query(
    `INSERT INTO compute_targets (id, organization_id, user_id, machine_name, platform, updated_at)
     VALUES ($1, $2, $3, $4, 'linux', now())`,
    [computeTargetId, organizationId, userId, label]
  );

  return { organizationId, computeTargetId };
}
