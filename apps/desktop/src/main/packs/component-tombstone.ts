import { COMPONENT_CURSOR_RANK_FLOOR } from "../../shared/component-cursor-rank-floor.js";
import { AGENT_COMPONENT_SYNC_SOURCE_KIND } from "../agent-sync/agent-session-sync-source.js";
import {
  componentCursorCanonicalRankSql,
  componentCursorRank,
} from "../database/component-cursor-rank.js";
import type { PrismaClient } from "../database/generated/client.js";
import type { DesktopPrisma } from "../database/prisma-client.js";
import { gatewayLog } from "../logging/gateway-logger.js";

export type ComponentTombstoneDb = Pick<DesktopPrisma, "write">;

export type ComponentOrderingKeyClient = Pick<PrismaClient, "$queryRawUnsafe">;

export type ComponentTombstoneInput = {
  uninstalledAt: string;
  scanInstant: string;
  whereSql: string;
  whereParams: readonly unknown[];
};

const ORDERING_KEY_STEP_MS = 1;

const HIGHEST_ORDERING_KEY_SQL = `SELECT MAX(${componentCursorCanonicalRankSql("last_seen_at")}) AS "highestKey" FROM agent_components`;

type HighestOrderingKeyRow = { highestKey: string | null };

const COMPONENT_LANE_SOURCE_KEY_GLOB = `${AGENT_COMPONENT_SYNC_SOURCE_KIND}:*`;

const COMPONENT_LANE_CURSOR_SQL = `SELECT observed_top_updated_at AS "observedTopUpdatedAt"
     FROM sync_state
    WHERE source_key GLOB $1`;

type ComponentLaneCursorRow = { observedTopUpdatedAt: string | null };

export async function applyComponentTombstone(
  db: ComponentTombstoneDb,
  input: ComponentTombstoneInput
): Promise<number> {
  return await db.write(async (client) => {
    const orderingKey = await reserveComponentOrderingKey(
      client,
      input.scanInstant
    );
    const affected = await client.$executeRawUnsafe(
      buildComponentTombstoneSql(input.whereSql),
      input.uninstalledAt,
      orderingKey,
      ...input.whereParams
    );
    return typeof affected === "number" ? affected : 0;
  });
}

function buildComponentTombstoneSql(whereSql: string): string {
  return `UPDATE agent_components
             SET uninstalled_at = $1,
                 last_seen_at = $2
           WHERE ${whereSql}`;
}

function parseOrderingInstant(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function nextComponentOrderingKey(
  scanInstant: string,
  highestExistingKey: string | null,
  highestCursorKey: string | null
): string {
  const scanMs = parseOrderingInstant(scanInstant);
  if (scanMs === null) {
    gatewayLog.warn(
      "component-tombstone",
      `unparseable scan instant ${JSON.stringify(scanInstant)}; tombstone ordering key left at the caller's value`
    );
    return scanInstant;
  }
  const floorsMs = [
    parseOrderingInstant(highestExistingKey),
    parseOrderingInstant(highestCursorKey),
  ].filter((ms): ms is number => ms !== null);
  const baseMs = Math.max(scanMs, ...floorsMs);
  const key = new Date(baseMs + ORDERING_KEY_STEP_MS).toISOString();
  warnOnUnclearedFloor(key, highestExistingKey, "stored maximum");
  warnOnUnclearedFloor(key, highestCursorKey, "durable lane cursor");
  return key;
}

export async function reserveComponentOrderingKey(
  client: ComponentOrderingKeyClient,
  scanInstant: string
): Promise<string> {
  const tableRows = await client.$queryRawUnsafe<HighestOrderingKeyRow[]>(
    HIGHEST_ORDERING_KEY_SQL
  );
  const cursorRows = await client.$queryRawUnsafe<ComponentLaneCursorRow[]>(
    COMPONENT_LANE_CURSOR_SQL,
    COMPONENT_LANE_SOURCE_KEY_GLOB
  );
  return nextComponentOrderingKey(
    scanInstant,
    tableRows[0]?.highestKey ?? null,
    highestCursorInLaneOrder(cursorRows)
  );
}

function warnOnUnclearedFloor(
  key: string,
  floor: string | null,
  label: string
): void {
  if (floor === null || key > floor) {
    return;
  }
  gatewayLog.warn(
    "component-tombstone",
    `component ordering key ${key} does not sort above the ${label} ${JSON.stringify(floor)}; the tombstone may not re-enter the sync lane`
  );
}

function highestCursorInLaneOrder(
  rows: readonly ComponentLaneCursorRow[]
): string | null {
  let highest: string | null = null;
  for (const row of rows) {
    const stored = row.observedTopUpdatedAt;
    const position = componentCursorRank(stored);
    if (position === COMPONENT_CURSOR_RANK_FLOOR) {
      reportUnreadableCursorPosition(stored);
      continue;
    }
    if (highest === null || position > highest) {
      highest = position;
    }
  }
  return highest;
}

function reportUnreadableCursorPosition(stored: string | null): void {
  if (stored === null || stored === COMPONENT_CURSOR_RANK_FLOOR) {
    return;
  }
  gatewayLog.warn(
    "component-tombstone",
    `durable lane cursor ${JSON.stringify(stored)} carries no readable instant; it cannot floor the tombstone ordering key`
  );
}
