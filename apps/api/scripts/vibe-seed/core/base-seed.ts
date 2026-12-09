import { SeedProfileName } from "@repo/database/scripts/seed/profiles";
import { runSeedProgram } from "@repo/database/scripts/seed/program";

export async function runBaseSeed(input: {
  databaseUrl: string;
  organizationId: string;
  userId: string;
  log: (message: string) => void;
}): Promise<void> {
  const write = (...parts: unknown[]) =>
    input.log(parts.map((part) => String(part)).join(" "));
  const logger = { log: write, warn: write, error: write };
  const result = await runSeedProgram({
    argv: [
      "--profile",
      SeedProfileName.CiPreview,
      "--organization-id",
      input.organizationId,
      "--user-id",
      input.userId,
    ],
    env: { ...process.env, DATABASE_URL: input.databaseUrl },
    logger,
  });
  if (result.exitCode !== 0) {
    throw new Error(`base seed failed: ${result.error ?? "unknown error"}`);
  }
}
