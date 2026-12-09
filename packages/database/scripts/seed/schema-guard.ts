import type { PrismaClient } from "../../generated/client";
import { SeedSetupFailureMarker } from "./setup-failure";

export async function assertEffectiveSchema(
  prisma: PrismaClient,
  expectedSchema: string | null
): Promise<void> {
  if (!expectedSchema || expectedSchema === "public") {
    return;
  }
  const rows = await prisma.$queryRaw<
    { current_schema: string | null }[]
  >`SELECT current_schema() AS current_schema`;
  const effective = rows[0]?.current_schema ?? null;
  if (effective !== expectedSchema) {
    throw new Error(
      `${SeedSetupFailureMarker.SchemaGuard}: expected to seed into schema "${expectedSchema}" but the connection resolves to "${effective ?? "<none>"}". Refusing to seed to avoid writing into the wrong schema.`
    );
  }
}
