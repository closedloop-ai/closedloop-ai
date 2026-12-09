import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  ATTRIBUTION_LIMITS,
  AttributionTier,
  Collection,
  RecipientKind,
  TimeSource,
  UnitKind,
} from "../dist/types/attribution-v1/constants.js";
import {
  decodeAttributionPage,
  verifyCompleteStage,
} from "../dist/types/attribution-v1/envelope.js";
import {
  dailyResultFixture,
  encodeFixture,
  pageResultFixture,
} from "../dist/types/attribution-v1/fixtures.js";
import { RequestRowKind } from "../dist/types/attribution-v1/result.js";

const REQUESTS = 34_104;
const ROWS_PER_PAGE = 448;
const synthetic = buildResult();
const hash = async (bytes) => createHash("sha256").update(bytes).digest();
const temp = mkdtempSync(join(tmpdir(), "attribution-v1-sizing-"));
const paths = Object.fromEntries(
  ["outbox", "staging", "retained"].map((key) => [key, join(temp, `${key}.db`)])
);
const databases = Object.fromEntries(
  Object.entries(paths).map(([key, file]) => [key, new DatabaseSync(file)])
);

try {
  for (const database of Object.values(databases)) {
    database.exec(
      "CREATE TABLE pages (ordinal INTEGER PRIMARY KEY, payload BLOB NOT NULL)"
    );
  }
  const cpu = process.cpuUsage();
  const pages = await pageResultFixture(synthetic, ROWS_PER_PAGE, hash);
  let plainBytes = 0;
  let encodedBytes = 0;
  let maxPlainBytes = 0;
  let maxEncodedBytes = 0;
  const enqueue = databases.outbox.prepare("INSERT INTO pages VALUES (?, ?)");
  for (const page of pages) {
    const plain = encodeFixture(page);
    const encoded = gzipSync(plain, { level: 6 });
    maxPlainBytes = Math.max(maxPlainBytes, plain.byteLength);
    maxEncodedBytes = Math.max(maxEncodedBytes, encoded.byteLength);
    plainBytes += plain.byteLength;
    encodedBytes += encoded.byteLength;
    enqueue.run(page.pageIndex, encoded);
  }
  if (
    maxPlainBytes > ATTRIBUTION_LIMITS.maxPlainBytes ||
    maxEncodedBytes > ATTRIBUTION_LIMITS.maxEncodedBytes
  ) {
    throw new Error("Sizing input exceeded v1 limits");
  }
  const start = performance.now();
  const verified = await stageAndRetain(databases);
  if (verified.ordered.length !== synthetic.rows.length) {
    throw new Error("Lost synthetic rows");
  }
  const transferMs = performance.now() - start;
  const used = process.cpuUsage(cpu);
  process.stdout.write(
    `${JSON.stringify({
      requests: REQUESTS,
      pages: pages.length,
      rows: synthetic.rows.length,
      plainBytes,
      encodedBytes,
      maxPlainBytes,
      maxEncodedBytes,
      cpuMs: (used.user + used.system) / 1000,
      peakRssBytes: process.resourceUsage().maxRSS * 1024,
      transferMs,
      diskBytes: Object.fromEntries(
        Object.entries(paths).map(([key, file]) => [key, statSync(file).size])
      ),
    })}\n`
  );
} finally {
  for (const database of Object.values(databases)) {
    database.close();
  }
  rmSync(temp, { recursive: true, force: true });
}

function stageAndRetain({ outbox, staging, retained }) {
  const stage = staging.prepare("INSERT INTO pages VALUES (?, ?)");
  const keep = retained.prepare("INSERT INTO pages VALUES (?, ?)");
  const decoded = [];
  for (const row of outbox
    .prepare("SELECT ordinal, payload FROM pages ORDER BY ordinal DESC")
    .iterate()) {
    stage.run(row.ordinal, row.payload);
    const plain = gunzipSync(row.payload, {
      maxOutputLength: ATTRIBUTION_LIMITS.maxPlainBytes,
    });
    decoded.push(decodeAttributionPage(plain));
    keep.run(row.ordinal, row.payload);
  }
  return verifyCompleteStage(decoded, hash);
}

function buildResult() {
  const rows = [];
  const allocations = new Map();
  const totals = new Map();
  const priceKey = {
    model: "synthetic-model",
    pricingTier: "standard",
    unitKind: UnitKind.Input,
  };
  const { manifest } = dailyResultFixture;
  for (let index = 0; index < REQUESTS; index++) {
    const effectiveAt = new Date(
      Date.UTC(2026, 9, 1) + index * 134_000
    ).toISOString();
    const day = effectiveAt.slice(0, 10);
    const recipient = {
      kind: RecipientKind.Branch,
      repo: "synthetic/repository",
      id: `refs/heads/branch-${index % 73}`,
    };
    const requestRef = createHash("sha256")
      .update(String(index))
      .digest("hex")
      .slice(0, 24);
    const units = 1 + (index % 127);
    const allocation = {
      date: { day },
      priceKey,
      units,
      recipient,
      tier: AttributionTier.T1,
      reason: "fixture-verified-write",
      firstAppearanceOrdinal: index,
    };
    rows.push(
      {
        collection: Collection.RequestPricing,
        ordinal: rows.length,
        payload: {
          kind: RequestRowKind.Request,
          requestRef,
          time: { effectiveAt, timeSource: TimeSource.Request },
          priceKey: {
            model: priceKey.model,
            pricingTier: priceKey.pricingTier,
          },
          fullPromptTokens: units,
        },
      },
      {
        collection: Collection.RequestPricing,
        ordinal: rows.length + 1,
        payload: { kind: RequestRowKind.Class, requestRef, priceKey, units },
      },
      {
        collection: Collection.RequestPricing,
        ordinal: rows.length + 2,
        payload: { kind: RequestRowKind.Allocation, requestRef, allocation },
      }
    );
    const key = JSON.stringify([day, recipient.id]);
    const prior = allocations.get(key);
    allocations.set(
      key,
      prior ? { ...prior, units: prior.units + units } : allocation
    );
    totals.set(day, (totals.get(day) ?? 0) + units);
  }
  return {
    manifest: {
      ...manifest,
      collections: [...manifest.collections, Collection.RequestPricing],
    },
    rows: [
      ...rows,
      ...Array.from(allocations.values(), (payload, ordinal) => ({
        collection: Collection.Allocations,
        ordinal,
        payload,
      })),
      ...Array.from(totals, ([day, units], ordinal) => ({
        collection: Collection.DailyTotals,
        ordinal,
        payload: { date: { day }, priceKey, units },
      })),
    ],
  };
}
