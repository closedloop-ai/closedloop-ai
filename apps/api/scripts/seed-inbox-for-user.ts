import { parseArgs } from "node:util";
import {
  type PrismaClient,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { usersService } from "@/app/users/service";
import { seedFirstPartyNotifications } from "./vibe-seed/domain/first-party-notifications";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const TEAMMATE_COUNT = 2;
const TEAMMATES = [
  { clerkId: "user_inbox_seed_ava_chen", firstName: "Ava", lastName: "Chen" },
  {
    clerkId: "user_inbox_seed_marcus_reid",
    firstName: "Marcus",
    lastName: "Reid",
  },
] as const;

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    options: {
      email: { type: "string" },
      "database-url": { type: "string" },
    },
  });
  const email = values.email?.trim();
  if (!email) {
    throw new Error("Pass --email <the email you sign in with>.");
  }
  loadApiLocalEnv();
  const databaseUrl = values["database-url"] ?? process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("No database: pass --database-url or set DATABASE_URL.");
  }
  const host = new URL(databaseUrl).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Refusing ${host}: this script only writes to a database on this machine.`
    );
  }
  process.env.DATABASE_URL = databaseUrl;

  const prisma = await withDb(toPrismaClient);
  const users = await prisma.user.findMany({
    where: { email: { equals: email, mode: "insensitive" } },
    orderBy: { createdAt: "desc" },
    select: { id: true, organizationId: true },
  });
  const user = users[0];
  if (!user) {
    throw new Error(
      `No user with ${email} in this database. Sign in once through the app first, so your user row exists.`
    );
  }
  if (users.length > 1) {
    console.log(
      `${users.length} users share that email; using the most recent one's organization.`
    );
  }
  await ensureTeammates(prisma, user.organizationId, user.id);
  await seedFirstPartyNotifications({
    prisma,
    organizationId: user.organizationId,
    userId: user.id,
    desktopStorePath: null,
    corpusShiftMs: 0,
    desktopAuth: null,
    now: new Date(),
    log: (message) => console.log(message),
  });
  const rows = await prisma.notification.count({
    where: { organizationId: user.organizationId, recipientId: user.id },
  });
  console.log(`Inbox rows for ${email}: ${rows}`);
  if (rows === 0) {
    console.log(
      "No rows were written: the organization has no documents, branches or sessions to put comments on."
    );
  }
}

async function ensureTeammates(
  prisma: PrismaClient,
  organizationId: string,
  userId: string
) {
  const others = await prisma.user.count({
    where: { organizationId, id: { not: userId } },
  });
  for (const teammate of TEAMMATES.slice(
    0,
    Math.max(0, TEAMMATE_COUNT - others)
  )) {
    await usersService.upsertByClerkIdAndOrg({
      clerkId: teammate.clerkId,
      organizationId,
      email: `${teammate.firstName.toLowerCase()}.${teammate.lastName.toLowerCase()}@inbox-seed.invalid`,
      firstName: teammate.firstName,
      lastName: teammate.lastName,
      avatarUrl: null,
      phoneNumber: null,
    });
  }
}

function loadApiLocalEnv() {
  try {
    process.loadEnvFile(".env.local");
  } catch {}
}

function toPrismaClient(db: TransactionClient | PrismaClient): PrismaClient {
  if (isFullPrismaClient(db)) {
    return db;
  }
  throw new Error("withDb returned a transaction client outside a transaction");
}

function isFullPrismaClient(
  db: TransactionClient | PrismaClient
): db is PrismaClient {
  return "$transaction" in db;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
