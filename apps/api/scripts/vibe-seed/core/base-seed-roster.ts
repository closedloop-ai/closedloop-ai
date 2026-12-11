import { TeamRole } from "@repo/api/src/types/teams";
import { ApproverRole } from "@repo/api/src/types/user";
import type { VibeSeedContext } from "../stage";
import type { SeedRoster } from "./base-seed-plan";
import { resolveHomeTeamId } from "./org-setup";
import { VIBE_SEED_TEAMMATES } from "./seed-people";

export function signedInPersonId(context: VibeSeedContext): string {
  return context.userId;
}

export async function homeTeamOwnerId(
  context: VibeSeedContext
): Promise<string | null> {
  const teamId = await resolveHomeTeamId(context);
  const owner = await context.prisma.teamMember.findFirst({
    where: {
      teamId,
      role: TeamRole.Owner,
      user: { organizationId: context.organizationId, active: true },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { userId: true },
  });
  return owner?.userId ?? null;
}

const ROLE_POOLS: Readonly<Record<ApproverRole, keyof RosterPools | null>> = {
  [ApproverRole.Pm]: "pms",
  [ApproverRole.Engineer]: "engineers",
  [ApproverRole.TechLead]: "engineers",
  [ApproverRole.Designer]: "designers",
  [ApproverRole.Stakeholder]: null,
};

type RosterPools = Pick<SeedRoster, "pms" | "engineers" | "designers">;

export async function loadSeedRoster(
  context: VibeSeedContext
): Promise<SeedRoster> {
  const admin = signedInPersonId(context);
  const rows = await context.prisma.user.findMany({
    where: {
      organizationId: context.organizationId,
      clerkId: { in: VIBE_SEED_TEAMMATES.map((person) => person.clerkId) },
    },
    select: { id: true, clerkId: true },
  });
  const idByClerkId = new Map(rows.map((row) => [row.clerkId, row.id]));
  const pools: { [K in keyof RosterPools]: string[] } = {
    pms: [],
    engineers: [],
    designers: [],
  };
  for (const person of VIBE_SEED_TEAMMATES) {
    const id = idByClerkId.get(person.clerkId);
    const pool = ROLE_POOLS[person.role];
    if (id && pool && id !== admin) {
      pools[pool].push(id);
    }
  }
  return { admin, ...pools };
}
