import { fileURLToPath } from "node:url";
import {
  backfillArchivedCreations,
  runAttributionBackfill,
} from "../app/agent-sessions/service/attribution/attribution-backfill";
import { creationAttributionReport } from "../app/agent-sessions/service/attribution/creation-attribution-report";
import { assertAttributionEvidenceOnForOrganizations } from "./attribution-script-gate";

function numberFlag(name: string): number | undefined {
  const index = process.argv.indexOf(name);
  if (index === -1) {
    return undefined;
  }
  const value = Number(process.argv[index + 1]);
  if (!(Number.isSafeInteger(value) && value > 0)) {
    throw new Error(`${name} requires a positive integer`);
  }
  return value;
}

function stringFlag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index === -1) {
    return undefined;
  }
  const value = process.argv[index + 1];
  if (!value) {
    throw new Error(`${name} requires a value`);
  }
  return value;
}

export async function main(): Promise<void> {
  const organizationId = stringFlag("--org");
  await assertAttributionEvidenceOnForOrganizations(
    organizationId ? [organizationId] : []
  );
  const sessionId = stringFlag("--archive-session");
  const audit = process.argv.includes("--audit-creations");
  if (audit || sessionId) {
    if (!organizationId || (audit && sessionId)) {
      throw new Error(
        "Supply --org and one of --audit-creations or --archive-session <session artifact UUID>"
      );
    }
    const result = sessionId
      ? await backfillArchivedCreations(organizationId, sessionId)
      : await creationAttributionReport(organizationId);
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  const outcome = await runAttributionBackfill({
    pageSize: numberFlag("--page-size"),
    maxPages: numberFlag("--max-pages"),
    organizationId,
    deferAllocationRecompute: process.argv.includes("--defer-recompute"),
  });
  process.stdout.write(`${JSON.stringify(outcome)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.stack : String(error)}\n`
    );
    process.exitCode = 1;
  });
}
