import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  posixRelative,
  SEALED_SUFFIX,
  walkFiles,
} from "./desktop-e2e-coverage-finalize";
import {
  isKeptRawMember,
  KEEP_RAW_DIR_ENV,
  KEPT_ENTRIES_DIR,
  KEPT_FILE_TAIL,
  KEPT_INVENTORY_FILE,
  KEPT_RECORDS_DIR,
  KEPT_TEMP_PREFIX,
  KEPT_UNREDUCED_DIR,
  type KeptLaunchEntry,
  KeptLaunchState,
  keptEntrySchema,
} from "./desktop-e2e-coverage-keep-raw";

export const KEEP_RAW_INVENTORY_FORMAT = "sa-e2e-cov-keep-raw-1";

const manifestSchema = z.object({
  sha: z.string().nullable().optional(),
  runId: z.string().nullable().optional(),
  runAttempt: z.string().nullable().optional(),
  leg: z.string().nullable().optional(),
  records: z.array(z.object({ path: z.string() })),
  unreduced: z.array(z.unknown()),
});

export type KeptReconciliation = {
  missing: string[];
  failed: string[];
  notInManifest: string[];
  unindexed: string[];
  unreducedInManifest: number;
  unreducedKept: number;
  staleTemps: number;
  unreadableEntries: number;
};

export type KeptInventory = {
  format: typeof KEEP_RAW_INVENTORY_FORMAT;
  runId: string | null;
  runAttempt: string | null;
  leg: string | null;
  manifest: {
    sha: string | null;
    runId: string | null;
    runAttempt: string | null;
    leg: string | null;
    records: number;
  } | null;
  complete: boolean;
  reconcile: KeptReconciliation;
  launches: KeptLaunchEntry[];
};

export type SealInputs = {
  keepDir: string;
  manifestFile: string | null;
  env: NodeJS.ProcessEnv;
};

export function sealKeptEvidence(inputs: SealInputs): {
  inventory: KeptInventory;
  sealedDir: string;
  refused: string[];
} {
  const keepDir = path.resolve(inputs.keepDir);
  const sealedDir = `${keepDir}${SEALED_SUFFIX}`;
  fs.rmSync(sealedDir, { recursive: true, force: true });
  fs.mkdirSync(sealedDir, { recursive: true });
  const staleTemps = [KEPT_RECORDS_DIR, KEPT_UNREDUCED_DIR].reduce(
    (sum, top) => sum + removeTemps(path.join(keepDir, top)),
    0
  );
  const { entries, unreadable } = readEntries(
    path.join(keepDir, KEPT_ENTRIES_DIR)
  );
  const manifest = readManifest(inputs.manifestFile);
  const reconcile = reconcileEntries(
    entries,
    manifest,
    keptDirsOnDisk(keepDir)
  );
  reconcile.staleTemps = staleTemps;
  reconcile.unreadableEntries = unreadable;
  for (const top of [KEPT_RECORDS_DIR, KEPT_UNREDUCED_DIR]) {
    if (fs.existsSync(path.join(keepDir, top))) {
      fs.renameSync(path.join(keepDir, top), path.join(sealedDir, top));
    }
  }
  const env = inputs.env;
  const inventory: KeptInventory = {
    format: KEEP_RAW_INVENTORY_FORMAT,
    runId: env.GITHUB_RUN_ID?.trim() || null,
    runAttempt: env.GITHUB_RUN_ATTEMPT?.trim() || null,
    leg: env.DESKTOP_E2E_SHARD?.trim() || null,
    manifest:
      manifest === null
        ? null
        : {
            sha: manifest.sha ?? null,
            runId: manifest.runId ?? null,
            runAttempt: manifest.runAttempt ?? null,
            leg: manifest.leg ?? null,
            records: manifest.records.length,
          },
    complete: manifest !== null && isComplete(reconcile),
    reconcile,
    launches: entries,
  };
  fs.writeFileSync(
    path.join(sealedDir, KEPT_INVENTORY_FILE),
    `${JSON.stringify(inventory, null, 2)}\n`
  );
  const { refused, unreadableDirs } = nonMembers(keepDir, sealedDir);
  if (refused.length > 0) {
    for (const dir of unreadableDirs) {
      fs.chmodSync(dir, 0o700);
    }
    fs.rmSync(sealedDir, { recursive: true, force: true });
  }
  return { inventory, sealedDir, refused };
}

function isComplete(reconcile: KeptReconciliation): boolean {
  return (
    reconcile.missing.length === 0 &&
    reconcile.failed.length === 0 &&
    reconcile.notInManifest.length === 0 &&
    reconcile.unindexed.length === 0 &&
    reconcile.unreducedKept === reconcile.unreducedInManifest &&
    reconcile.staleTemps === 0 &&
    reconcile.unreadableEntries === 0
  );
}

function reconcileEntries(
  entries: readonly KeptLaunchEntry[],
  manifest: z.infer<typeof manifestSchema> | null,
  onDisk: ReadonlySet<string>
): KeptReconciliation {
  const listed = new Set(manifest?.records.map((record) => record.path) ?? []);
  const entered = new Set(
    entries.flatMap((entry) => (entry.record === null ? [] : [entry.record]))
  );
  const kept = new Set(
    entries
      .filter((entry) => entry.state === KeptLaunchState.Kept)
      .map((entry) => entry.dir)
  );
  return {
    missing: [...listed].filter((record) => !entered.has(record)).sort(),
    failed: entries
      .filter((entry) => entry.state === KeptLaunchState.Failed)
      .map((entry) => entry.dir),
    notInManifest:
      manifest === null
        ? []
        : [...entered].filter((record) => !listed.has(record)).sort(),
    unindexed: [...onDisk].filter((dir) => !kept.has(dir)).sort(),
    unreducedInManifest: manifest?.unreduced.length ?? 0,
    unreducedKept: entries.filter(
      (entry) => entry.record === null && entry.state === KeptLaunchState.Kept
    ).length,
    staleTemps: 0,
    unreadableEntries: 0,
  };
}

function readManifest(
  file: string | null
): z.infer<typeof manifestSchema> | null {
  if (!file) {
    return null;
  }
  try {
    const parsed = manifestSchema.safeParse(
      JSON.parse(fs.readFileSync(file, "utf8"))
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function filesUnder(root: string): string[] {
  return walkFiles(root)
    .map((file) => posixRelative(root, file))
    .sort();
}

function readEntries(entriesDir: string): {
  entries: KeptLaunchEntry[];
  unreadable: number;
} {
  const entries: KeptLaunchEntry[] = [];
  let unreadable = 0;
  for (const name of filesUnder(entriesDir)) {
    if (!name.endsWith(".json")) {
      unreadable += 1;
      continue;
    }
    try {
      const parsed = keptEntrySchema.safeParse(
        JSON.parse(fs.readFileSync(path.join(entriesDir, name), "utf8"))
      );
      if (parsed.success) {
        entries.push(parsed.data);
      } else {
        unreadable += 1;
      }
    } catch {
      unreadable += 1;
    }
  }
  return {
    entries: entries.sort((a, b) =>
      a.dir < b.dir ? -1 : Number(a.dir > b.dir)
    ),
    unreadable,
  };
}

function keptDirsOnDisk(keepDir: string): Set<string> {
  const out = new Set<string>();
  for (const top of [KEPT_RECORDS_DIR, KEPT_UNREDUCED_DIR]) {
    for (const name of filesUnder(path.join(keepDir, top))) {
      const full = `${top}/${name}`;
      out.add(full.replace(KEPT_FILE_TAIL, ""));
    }
  }
  return out;
}

function nonMembers(
  keepDir: string,
  sealedDir: string
): { refused: string[]; unreadableDirs: string[] } {
  const keep = listTree(keepDir);
  const sealed = listTree(sealedDir);
  const refused = [
    ...keep.files.filter((name) => !name.startsWith(`${KEPT_ENTRIES_DIR}/`)),
    ...keep.refused,
    ...sealed.files.filter((name) => !isKeptRawMember(name)),
    ...sealed.refused,
  ].sort();
  return { refused, unreadableDirs: sealed.unreadableDirs };
}

function removeTemps(root: string): number {
  if (!fs.existsSync(root)) {
    return 0;
  }
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { recursive: true, withFileTypes: true });
  } catch {
    return 0;
  }
  const temps = entries
    .filter(
      (entry) => entry.isDirectory() && entry.name.startsWith(KEPT_TEMP_PREFIX)
    )
    .map((entry) => path.join(entry.parentPath, entry.name));
  for (const temp of temps) {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  return temps.length;
}
function main(): void {
  const keepDir = process.env[KEEP_RAW_DIR_ENV];
  if (!(keepDir && path.isAbsolute(keepDir))) {
    console.log(
      `::error::raw evidence seal: ${KEEP_RAW_DIR_ENV} is not an absolute directory; nothing was sealed.`
    );
    process.exitCode = 1;
    return;
  }
  const { inventory, sealedDir, refused } = sealKeptEvidence({
    keepDir,
    manifestFile: process.env.COVERAGE_MANIFEST?.trim() || null,
    env: process.env,
  });
  if (refused.length > 0) {
    console.log(
      `::error::raw renderer evidence refused: unexpected files in the sealed evidence: ${refused.join(", ")}. Nothing was uploaded and the sealed raw evidence directory was deleted.`
    );
    process.exitCode = 1;
    return;
  }
  const output = process.env.GITHUB_OUTPUT;
  if (output) {
    fs.appendFileSync(
      output,
      `sealed_dir=${sealedDir}\ncomplete=${inventory.complete}\n`
    );
  }
  const { reconcile } = inventory;
  console.log(
    `desktop e2e raw evidence: ${inventory.launches.length} launches, complete ${inventory.complete} (${reconcile.missing.length} records without an entry, ${reconcile.failed.length} failed copies, ${reconcile.notInManifest.length} not in the manifest, ${reconcile.unindexed.length} unindexed, unreduced ${reconcile.unreducedKept} of ${reconcile.unreducedInManifest}, ${reconcile.staleTemps} half-done copies removed, ${reconcile.unreadableEntries} unreadable entries, manifest ${inventory.manifest === null ? "unread" : "read"})`
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}

type TreeListing = {
  files: string[];
  refused: string[];
  unreadableDirs: string[];
};

function listTree(root: string): TreeListing {
  const listing: TreeListing = { files: [], refused: [], unreadableDirs: [] };
  if (fs.lstatSync(root, { throwIfNoEntry: false }) === undefined) {
    return listing;
  }
  const visit = (dir: string): void => {
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      listing.refused.push(posixRelative(root, dir) || ".");
      listing.unreadableDirs.push(dir);
      return;
    }
    for (const name of names) {
      const full = path.join(dir, name);
      const stat = fs.lstatSync(full, { throwIfNoEntry: false });
      if (stat?.isDirectory()) {
        visit(full);
      } else if (stat?.isFile()) {
        listing.files.push(posixRelative(root, full));
      } else {
        listing.refused.push(posixRelative(root, full));
      }
    }
  };
  visit(root);
  return listing;
}
