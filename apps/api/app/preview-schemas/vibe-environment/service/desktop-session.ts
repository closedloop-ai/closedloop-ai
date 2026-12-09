import { quoteIdentifier } from "@repo/database/scripts/db-utils";
import { VibeSeedRestoreError } from "@repo/database/scripts/vibe-environment-restore";
import type pg from "pg";
import { v7 } from "uuid";
import { DESKTOP_REFRESH_TOKEN_TTL_MS } from "@/app/desktop/session/service";
import { type ClerkUser, clerkService } from "@/lib/auth/clerk-service";
import { ed25519SpkiBase64ToPem } from "@/lib/auth/ed25519-spki-pem";

export type DesktopAuthClaim = {
  refreshTokenHash: string;
  publicKeySpki: string;
  gatewayId: string;
};

export type PersonDesktopSession = {
  sessionId: string;
  userId: string;
  created: boolean;
};

type Client = Pick<pg.Client, "query">;

export async function mintPersonDesktopSession(
  client: Client,
  schema: string,
  person: { clerkUserId: string; clerkOrgId: string },
  claim: DesktopAuthClaim,
  now: Date,
  getUser: (clerkUserId: string) => Promise<ClerkUser> = (id) =>
    clerkService.getUser(id)
): Promise<PersonDesktopSession> {
  const s = quoteIdentifier(schema);
  const organizationId = await findBoundOrganization(
    client,
    s,
    person.clerkOrgId
  );
  const userId = await ensurePersonUser(
    client,
    s,
    organizationId,
    person.clerkUserId,
    getUser
  );
  const existing = await client.query<{ session_id: string; user_id: string }>(
    `SELECT t.session_id, d.user_id FROM ${s}."desktop_refresh_tokens" t
     JOIN ${s}."desktop_sessions" d ON d.id = t.session_id
     WHERE t.token_hash = $1`,
    [claim.refreshTokenHash]
  );
  const prior = existing.rows[0];
  if (prior) {
    if (prior.user_id !== userId) {
      throw new VibeSeedRestoreError(
        "this Desktop claim already belongs to another user; prepare a fresh Desktop profile"
      );
    }
    return { sessionId: prior.session_id, userId, created: false };
  }
  const boundPublicKey = toPem(claim.publicKeySpki);
  const expiresAt = new Date(now.getTime() + DESKTOP_REFRESH_TOKEN_TTL_MS);
  const sessionId = v7();
  await client.query("BEGIN");
  try {
    await client.query(
      `INSERT INTO ${s}."desktop_sessions"
         (id, user_id, organization_id, gateway_id, bound_public_key, metadata, expires_at, last_used_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, '{}'::jsonb, $6, $7, $7)`,
      [
        sessionId,
        userId,
        organizationId,
        claim.gatewayId,
        boundPublicKey,
        expiresAt,
        now,
      ]
    );
    await client.query(
      `INSERT INTO ${s}."desktop_refresh_tokens" (id, session_id, family_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [v7(), sessionId, v7(), claim.refreshTokenHash, expiresAt]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
  return { sessionId, userId, created: true };
}

async function findBoundOrganization(
  client: Client,
  s: string,
  clerkOrgId: string
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM ${s}."organizations" WHERE clerk_id = $1`,
    [clerkOrgId]
  );
  const organization = rows[0];
  if (!organization) {
    throw new VibeSeedRestoreError(
      "no organization in this environment belongs to the person's Clerk org yet; sign in to the environment's app (creating the org in blank mode) and dispatch again"
    );
  }
  return organization.id;
}

async function ensurePersonUser(
  client: Client,
  s: string,
  organizationId: string,
  clerkUserId: string,
  getUser: (clerkUserId: string) => Promise<ClerkUser>
): Promise<string> {
  const find = () =>
    client.query<{ id: string }>(
      `SELECT id FROM ${s}."users" WHERE clerk_id = $1 AND organization_id = $2`,
      [clerkUserId, organizationId]
    );
  const found = (await find()).rows[0];
  if (found) {
    return found.id;
  }
  const profile = await getUser(clerkUserId);
  await client.query(
    `INSERT INTO ${s}."users"
       (id, clerk_id, organization_id, email, first_name, last_name, avatar_url, phone_number, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
     ON CONFLICT (clerk_id, organization_id) DO NOTHING`,
    [
      v7(),
      clerkUserId,
      organizationId,
      profile.email,
      profile.firstName,
      profile.lastName,
      profile.imageUrl,
      profile.phoneNumber,
    ]
  );
  const created = (await find()).rows[0];
  if (!created) {
    throw new VibeSeedRestoreError("the person's user could not be created");
  }
  return created.id;
}

function toPem(publicKeySpki: string): string {
  try {
    return ed25519SpkiBase64ToPem(publicKeySpki);
  } catch (error) {
    throw new VibeSeedRestoreError(
      `publicKeySpki is not an Ed25519 public key: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

export async function listBoundClerkOrgIds(
  client: Client,
  schema: string
): Promise<string[]> {
  const { rows } = await client.query<{ clerk_id: string | null }>(
    `SELECT clerk_id FROM ${quoteIdentifier(schema)}."organizations" WHERE clerk_id IS NOT NULL`
  );
  return rows.flatMap((row) => (row.clerk_id === null ? [] : [row.clerk_id]));
}
