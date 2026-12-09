import { pathToFileURL } from "node:url";
import { withDb } from "@repo/database";
import { encryptIntegrationToken } from "@/lib/integration-encryption";

const BATCH_SIZE = 50;

export type BackfillRow = {
  id: string;
  accessToken: string;
};

export type BackfillConfig<T extends BackfillRow> = {
  label: string;
  count: () => Promise<number>;
  findBatch: (afterId: string | null) => Promise<T[]>;
  update: (row: T, data: { accessTokenEncrypted: string }) => Promise<number>;
};

async function encryptRow<T extends BackfillRow>(
  config: BackfillConfig<T>,
  row: T,
  dryRun: boolean
): Promise<boolean> {
  const accessTokenEncrypted = await encryptIntegrationToken(row.accessToken);

  if (dryRun) {
    return true;
  }

  const written = await config.update(row, { accessTokenEncrypted });

  return written > 0;
}

export async function backfillIntegration<T extends BackfillRow>(
  config: BackfillConfig<T>,
  dryRun: boolean
): Promise<void> {
  const total = await config.count();

  if (total === 0) {
    console.log(`${config.label}: no rows need backfill, skipping.`);
    return;
  }

  const suffix = dryRun ? " (DRY RUN)" : "";
  console.log(`${config.label}: ${total} rows need backfill.${suffix}`);

  let processed = 0;
  let failures = 0;
  let raced = 0;

  let afterId: string | null = null;
  let rows = await config.findBatch(afterId);

  while (rows.length > 0) {
    for (const row of rows) {
      try {
        if (await encryptRow(config, row, dryRun)) {
          processed++;
        } else {
          raced++;
        }
      } catch (error) {
        console.error(
          `${config.label}: failed to encrypt row ${row.id}:`,
          error
        );
        failures++;
      }
    }

    console.log(
      `${config.label}: encrypted ${processed}/${total} rows${suffix}`
    );

    afterId = rows.at(-1)?.id ?? null;
    rows = afterId === null ? [] : await config.findBatch(afterId);
  }

  if (raced > 0) {
    console.log(
      `${config.label}: ${raced} rows changed under the backfill and were left alone.`
    );
  }

  console.log(
    `${config.label}: backfill complete. Processed ${processed}/${total}, ${raced} raced, ${failures} failures.`
  );

  if (failures > 0) {
    throw new Error(
      `Failed to encrypt ${failures} of ${processed + failures} rows`
    );
  }
}

export async function backfillSlackIntegrations(
  dryRun: boolean
): Promise<void> {
  await backfillIntegration(
    {
      label: "SlackIntegration",
      count: () =>
        withDb((db) =>
          db.slackIntegration.count({
            where: { accessTokenEncrypted: null },
          })
        ),
      findBatch: (afterId) =>
        withDb((db) =>
          db.slackIntegration.findMany({
            where: { accessTokenEncrypted: null, ...afterRow(afterId) },
            select: {
              id: true,
              accessToken: true,
            },
            take: BATCH_SIZE,
            orderBy: { id: "asc" },
          })
        ),
      update: (row, data) =>
        withDb((db) =>
          db.slackIntegration.updateMany({
            where: {
              id: row.id,
              accessToken: row.accessToken,
              accessTokenEncrypted: null,
            },
            data,
          })
        ).then((result) => result.count),
    },
    dryRun
  );
}

async function main(): Promise<void> {
  const dryRun = Boolean(process.env.DRY_RUN);

  console.log(
    `Starting integration token backfill...${dryRun ? " (DRY RUN — no writes)" : ""}`
  );

  if (!process.env.KMS_KEY_ARN) {
    console.error("Error: KMS_KEY_ARN environment variable is required.");
    process.exit(1);
  }

  if (!process.env.DATABASE_URL) {
    console.error("Error: DATABASE_URL environment variable is required.");
    process.exit(1);
  }

  try {
    await backfillSlackIntegrations(dryRun);
    console.log("Backfill complete.");
  } catch (error) {
    console.error("Backfill failed:", error);
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}

function afterRow(afterId: string | null) {
  return afterId === null ? {} : { id: { gt: afterId } };
}
