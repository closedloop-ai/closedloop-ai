import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { keys } from "@repo/database/keys";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createSessionArtifact,
  insertDetailWithoutOrganization,
  readParity,
  seedWorld,
} from "@/__tests__/integration/session-detail-list-columns-parity.test-helpers";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { resolveOwnerSortKey } from "@/app/agent-sessions/service/session-display-sort";

const DATABASE_URL = keys().DATABASE_URL;
const organizations = createCommittedTestOrganizationTracker();

const JS_WHITESPACE = Array.from({ length: 0x1_00_00 }, (_, code) =>
  String.fromCharCode(code)
).filter((char) => char.trim() === "");

const RESYNC_UPDATED_AT = "2026-10-01T12:00:00.000Z";
const RESYNC_ENDED_AT = "2026-10-01T11:30:00.000Z";

const LOCK_WAIT_POLL_MS = 20;
const LOCK_WAIT_ATTEMPTS = 500;

const CHECK_VIOLATION_SQLSTATE = "23514";
const RENAMED_FIRST_NAME = "Anya";

type Owner = {
  firstName: string | null;
  lastName: string | null;
  email: string;
};

describe.skipIf(!DATABASE_URL)(
  "ISS-13034 session_detail list columns at their input edges",
  () => {
    let client: Client;

    beforeAll(async () => {
      client = new Client({ connectionString: DATABASE_URL });
      await client.connect();
    });

    afterAll(async () => {
      await client.end();
    });

    afterEach(() => organizations.cleanup());

    it("keys the owner as resolveOwnerSortKey does across JavaScript whitespace and case-expanding letters", async () => {
      const email = "Pad.Ded@Example.COM";
      const owners: Owner[] = [
        ...JS_WHITESPACE.flatMap((space) => [
          { firstName: `${space}Ann${space}`, lastName: null, email },
          { firstName: space, lastName: "Able", email },
          {
            firstName: space,
            lastName: space,
            email: `${space}${email}${space}`,
          },
        ]),
        { firstName: "İlkay", lastName: "Straße", email },
        { firstName: null, lastName: "", email: ` ${email} ` },
      ];

      const { rows } = await client.query<{ key: string | null }>(
        `SELECT session_detail_owner_sort_key(
                  o."first_name", o."last_name", o."email"
                ) AS "key"
           FROM unnest($1::text[], $2::text[], $3::text[]) WITH ORDINALITY
                AS o("first_name", "last_name", "email", "position")
          ORDER BY o."position"`,
        [
          owners.map((owner) => owner.firstName),
          owners.map((owner) => owner.lastName),
          owners.map((owner) => owner.email),
        ]
      );

      expect(rows.map((row) => row.key)).toEqual(
        owners.map((assignee) =>
          resolveOwnerSortKey({ artifact: { assignee } })
        )
      );
    });

    it("clears the owner key when the owning user is deleted", async () => {
      const world = await seedWorld(organizations);
      const ids = await Promise.all([
        createSessionArtifact(world, world.ownerId),
        createSessionArtifact(world, world.otherOwnerId),
      ]);

      await client.query("BEGIN");
      try {
        for (const artifactId of ids) {
          await insertDetailWithoutOrganization(client, world, artifactId);
        }
        await client.query('DELETE FROM "users" WHERE "id" = $1', [
          world.otherOwnerId,
        ]);

        const { actual, expected } = await readParity(client, ids);
        expect(actual).toEqual(expected);
      } finally {
        await client.query("ROLLBACK");
      }
    });

    it("keeps the session_detail write an artifact update waited on", async () => {
      const world = await seedWorld(organizations);
      const ids = await Promise.all([
        createSessionArtifact(world, world.ownerId, SESSION_STATUS.ACTIVE),
        createSessionArtifact(world, world.otherOwnerId, SESSION_STATUS.ACTIVE),
      ]);
      for (const artifactId of ids) {
        await insertDetailWithoutOrganization(client, world, artifactId);
      }
      const pid = await backendPid(client);

      const writer = new Client({ connectionString: DATABASE_URL });
      await writer.connect();
      try {
        await writer.query("BEGIN");
        await writer.query(
          `UPDATE "session_detail"
              SET "session_ended_at" = $2::timestamp, "updated_at" = $3::timestamp
            WHERE "artifact_id" = $1::uuid`,
          [ids[0], RESYNC_ENDED_AT, RESYNC_UPDATED_AT]
        );
        const ending = settled(
          client.query(
            `UPDATE "artifacts" SET "status" = $2, "updated_at" = now()
              WHERE "id" = $1::uuid`,
            [ids[0], SESSION_STATUS.INACTIVE]
          )
        );
        await waitUntilBlockedBy(writer, pid);
        await writer.query("COMMIT");
        expect(await ending).toBeNull();
      } finally {
        await writer.end();
      }

      const { actual, expected } = await readParity(client, ids);
      expect(actual).toEqual(expected);
    }, 20_000);

    it("refuses an organization_id update naming another organization, and follows the artifact's", async () => {
      const world = await seedWorld(organizations);
      const otherWorld = await seedWorld(organizations);
      const ids = await Promise.all([
        createSessionArtifact(world, world.ownerId),
        createSessionArtifact(world, world.otherOwnerId),
      ]);
      for (const artifactId of ids) {
        await insertDetailWithoutOrganization(client, world, artifactId);
      }

      const refusal = await settled(
        client.query(
          `UPDATE "session_detail" SET "organization_id" = $2::uuid
            WHERE "artifact_id" = $1::uuid`,
          [ids[0], otherWorld.organizationId]
        )
      );
      expect(refusal).toMatchObject({ code: CHECK_VIOLATION_SQLSTATE });

      try {
        await client.query(
          `UPDATE "artifacts" SET "organization_id" = $2::uuid
            WHERE "id" = $1::uuid`,
          [ids[0], otherWorld.organizationId]
        );
        const { actual, expected } = await readParity(client, ids);
        expect(actual).toEqual(expected);
      } finally {
        await client.query('DELETE FROM "artifacts" WHERE "id" = $1::uuid', [
          ids[0],
        ]);
      }
    });

    it("keeps a rename a status-only artifact update waited on", async () => {
      const world = await seedWorld(organizations);
      const ids = await Promise.all([
        createSessionArtifact(world, world.ownerId, SESSION_STATUS.ACTIVE),
        createSessionArtifact(world, world.otherOwnerId, SESSION_STATUS.ACTIVE),
      ]);
      for (const artifactId of ids) {
        await insertDetailWithoutOrganization(client, world, artifactId);
      }
      const pid = await backendPid(client);

      const renamer = new Client({ connectionString: DATABASE_URL });
      await renamer.connect();
      try {
        await renamer.query("BEGIN");
        await renamer.query(
          `UPDATE "users" SET "first_name" = $2 WHERE "id" = $1::uuid`,
          [world.ownerId, RENAMED_FIRST_NAME]
        );
        const ending = settled(
          client.query(
            `UPDATE "artifacts" SET "status" = $2 WHERE "id" = $1::uuid`,
            [ids[0], SESSION_STATUS.INACTIVE]
          )
        );
        await waitUntilBlockedBy(renamer, pid);
        await renamer.query("COMMIT");
        expect(await ending).toBeNull();
      } finally {
        await renamer.end();
      }

      const { actual, expected } = await readParity(client, ids);
      expect(actual).toEqual(expected);
    }, 20_000);

    it("keeps a reassignment a rename of the previous owner waited on", async () => {
      const world = await seedWorld(organizations);
      const ids = await Promise.all([
        createSessionArtifact(world, world.ownerId),
        createSessionArtifact(world, world.ownerId),
      ]);
      for (const artifactId of ids) {
        await insertDetailWithoutOrganization(client, world, artifactId);
      }
      const pid = await backendPid(client);

      const reassigner = new Client({ connectionString: DATABASE_URL });
      await reassigner.connect();
      try {
        await reassigner.query("BEGIN");
        await reassigner.query(
          `UPDATE "artifacts" SET "assignee_id" = $2::uuid WHERE "id" = $1::uuid`,
          [ids[0], world.otherOwnerId]
        );
        const renaming = settled(
          client.query(
            `UPDATE "users" SET "first_name" = $2 WHERE "id" = $1::uuid`,
            [world.ownerId, RENAMED_FIRST_NAME]
          )
        );
        await waitUntilBlockedBy(reassigner, pid);
        await reassigner.query("COMMIT");
        expect(await renaming).toBeNull();
      } finally {
        await reassigner.end();
      }

      const { actual, expected } = await readParity(client, ids);
      expect(actual).toEqual(expected);
    }, 20_000);
  }
);

async function backendPid(connection: Client): Promise<number> {
  const {
    rows: [{ pid }],
  } = await connection.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
  return pid;
}

function settled(query: Promise<unknown>): Promise<unknown> {
  return query.then(
    () => null,
    (error: unknown) => error
  );
}

async function waitUntilBlockedBy(holder: Client, pid: number): Promise<void> {
  for (let attempt = 0; attempt < LOCK_WAIT_ATTEMPTS; attempt += 1) {
    const {
      rows: [{ blocked }],
    } = await holder.query<{ blocked: boolean }>(
      "SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked",
      [pid]
    );
    if (blocked) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, LOCK_WAIT_POLL_MS));
  }
  throw new Error(`backend ${pid} never waited on the holding transaction`);
}
