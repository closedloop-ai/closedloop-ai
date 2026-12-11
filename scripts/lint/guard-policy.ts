export const GuardClass = {
  Existential: "existential",
  Contract: "contract",
  Hygiene: "hygiene",
  Meta: "meta",
} as const;
export type GuardClass = (typeof GuardClass)[keyof typeof GuardClass];

export const GuardTier = {
  T0: "T0",
  T05: "T0.5",
  T1: "T1",
  T2: "T2",
  T3: "T3",
  T4: "T4",
} as const;
export type GuardTier = (typeof GuardTier)[keyof typeof GuardTier];

const GUARD_CLASS_RANK: Readonly<Record<GuardClass, number>> = {
  [GuardClass.Existential]: 3,
  [GuardClass.Contract]: 2,
  [GuardClass.Hygiene]: 1,
  [GuardClass.Meta]: 0,
};

export type GuardDeclaration = {
  id: string;
  guardClass: GuardClass;
  guardTier: GuardTier;
  prevents: string;
  jobs: readonly string[];
};

export const STANDALONE_GUARDS: readonly GuardDeclaration[] = [
  {
    id: "source-gates",
    guardClass: GuardClass.Existential,
    guardTier: GuardTier.T1,
    prevents:
      "A browser-reachable package importing the Electron gateway operations, or a second Datadog site allowlist silently falling behind the security control it copies (FEA-1511 / PRD-430 AC-040.4).",
    jobs: ["lint"],
  },
  {
    id: "merge-group-required-contexts",
    guardClass: GuardClass.Existential,
    guardTier: GuardTier.T1,
    prevents:
      "A required context that cannot dispatch on `merge_group` — which wedges every merge group — or one a skipped job satisfies vacuously (ISS-4480 / PLN-1544).",
    jobs: ["lint"],
  },
  {
    id: "test-filter-coverage",
    guardClass: GuardClass.Existential,
    guardTier: GuardTier.T1,
    prevents:
      "A workspace package shipping a green test suite the required `test` context never collects, so that context passes having validated nothing (FEA-4110, PRD-564 Wave 3) — and, since ISS-7034, a package whose suites DO run but declare no `test:coverage`, so the coverage report silently discards every file they execute, including files owned by other packages.",
    jobs: ["lint"],
  },
  {
    id: "e2e-guards",
    guardClass: GuardClass.Existential,
    guardTier: GuardTier.T1,
    prevents:
      "A `@smoke` subset that is undocumented, unselectable, quarantine-colliding, or over its ceiling, and an E2E exclusion with no tracking slug or an indefinite expiry — both of which the `e2e` job rejects in its SETUP, where neither a local `playwright test` run nor any other local command could see them until ISS-10398.",
    jobs: ["lint"],
  },
  {
    id: "feature-map-writer",
    guardClass: GuardClass.Contract,
    guardTier: GuardTier.T1,
    prevents:
      "A feature PR editing `.claude/skills/control/FEATURE_MAP.md` or `feature-map.json`, which only the feature-map-sync workflow and the feature-map-refresh skill write (ISS-11262): the edit conflicts with every concurrent PR touching the map and is overwritten by the next regeneration. Also any file other than the two map files on `bot/feature-map-sync`, whose PR merges itself (ISS-13404). Both rules fire only on local runs (the pre-push `pnpm verify` and the feature-map-refresh skill); the batch lint job's step diffs an empty range (ISS-14744).",
    jobs: ["lint"],
  },
  {
    id: "storybook-state-order",
    guardClass: GuardClass.Contract,
    guardTier: GuardTier.T1,
    prevents:
      "A Surfaces, Patterns or Composites entry listing its stories out of the one fixed order (Default, then Loading, Syncing, Empty, No Matches, Error, Not Found, No Permission, Unavailable, Stale, then the page's own states, then variants; ISS-12332). `validate:catalog` checks the same rule, but only in `storybook-build`, which no pull request waits on.",
    jobs: ["lint"],
  },
  {
    id: "destructive-migrations",
    guardClass: GuardClass.Existential,
    guardTier: GuardTier.T1,
    prevents:
      "A DROP/RENAME/retype column, or a backdated desktop migration prefix, reaching a database that already applied a later migration — corruption the desktop forward-only runner refuses outright (AC-011 / FEA-1520).",
    jobs: ["destructive-migration-lint"],
  },
  {
    id: "migration-immutability",
    guardClass: GuardClass.Existential,
    guardTier: GuardTier.T1,
    prevents:
      "An already-merged migration being edited, deleted, or renamed — checksum drift that breaks `prisma migrate dev` replay for every database that applied the old version, and refuses to boot the desktop SQLite runner outright (ISS-4565 / FEA-1791).",
    jobs: ["migration-immutability"],
  },
  {
    id: "raw-sql-pk",
    guardClass: GuardClass.Contract,
    guardTier: GuardTier.T1,
    prevents:
      "A raw-SQL INSERT omitting a client-default primary-key column, which fails at runtime rather than at build time.",
    jobs: ["lint"],
  },
  {
    id: "api-contract-removals",
    guardClass: GuardClass.Contract,
    guardTier: GuardTier.T3,
    prevents:
      "Removing a server→client response field together with its last consumer — typecheck stays green while stale bundles still read it through the deploy window (the #1357 `workstreams` regression; FEA-1519 / PRD-440 INV-2).",
    jobs: ["api-contract-lint"],
  },
  {
    id: "collector-vendoring-peer",
    guardClass: GuardClass.Contract,
    guardTier: GuardTier.T1,
    prevents:
      "The collector vendoring ledger attesting a deployment state example-infrastructure does not have — a key listed in `vendoredKeys` that the deny-by-default `redaction` allow-list never received, or a generated processor block absent from (or stale in) the deployed template. Both strip telemetry before Datadog sees it with every in-repo gate green (ISS-8177 / ISS-8015 / ISS-9220).",
    jobs: ["collector-vendoring-peer"],
  },
  {
    id: "grandfather-line-growth",
    guardClass: GuardClass.Hygiene,
    guardTier: GuardTier.T1,
    prevents:
      "A file on the shrink-only `noExcessiveLinesPerFile` grandfather list growing net-positive, or being added to that list to route around the 1,000-line ceiling (ISS-4709 / ISS-4843).",
    jobs: ["lint"],
  },
  {
    id: "actionlint",
    guardClass: GuardClass.Existential,
    guardTier: GuardTier.T1,
    prevents:
      "A workflow that GitHub rejects or misreads reaching `main`: an unknown key, an expression reading a job output, step id, matrix key or input that does not exist (which evaluates to an empty string, not an error), an undefined `needs:` job, or a field on actionlint's fixed untrusted-input list (such as a pull request's title, body or head ref, a comment body or a commit message) interpolated into a `run:` script. Other PR-written fields, such as `github.event.pull_request.user.login`, are not on that list and pass (ISS-4434; `.github/actionlint.yaml` had been committed since FEA-2160 with nothing running it).",
    jobs: ["lint"],
  },
  {
    id: "machine-specific-source-paths",
    guardClass: GuardClass.Hygiene,
    guardTier: GuardTier.T4,
    prevents:
      "A machine-specific absolute home path (`/Users/<name>/…`) baked into a fixture or sample path, which only reproduces on its author's laptop.",
    jobs: ["nightly-guards"],
  },
  {
    id: "critic-gates-coverage",
    guardClass: GuardClass.Meta,
    guardTier: GuardTier.T4,
    prevents:
      "A typo or narrowed trigger in `.closedloop-ai/settings/critic-gates.json` dropping a required code-review auditor while CI stays green (ISS-5122); a critic name routed there that registers no `.claude/agents` definition — missing, escaping the directory, unreadable, or declaring a different frontmatter name — which runs a generic reviewer whose zero findings read as the domain critic's; and a dead `AGENTS.md` Review Soul pointer, the only channel that delivers doctrine to a dispatched critic (ISS-7953).",
    jobs: ["nightly-guards"],
  },
];

export const PLACEMENT_EXCEPTIONS: readonly {
  id: string;
  job: string;
  reason: string;
}[] = [
  {
    id: "grandfather-line-growth",
    job: "lint",
    reason:
      'ISS-6246 — hygiene on the required `lint` lane, and the ONE entry that survived the T4 demotion. The ticket assumed the blocker was the `fetch-depth: 0` checkout, which the new `nightly-guards` lane could have given it. It is not. The gate diffs against `merge-base(<base>, HEAD)`, and on a `schedule` run of `main` the base resolves to `origin/main` while HEAD IS `origin/main` — merge base is HEAD, the diff is empty, and it would report "nothing grew" every night forever (measured 2026-09-14: 0 files differ). Demoting it as specified would disarm it silently. Giving it a meaningful nightly base redefines what it MEASURES — a day’s growth is not a PR’s growth — which is a decision for a human, not this lane.',
  },
];

export const MAX_PLACEMENT_EXCEPTIONS = 1;

export const GuardPolicyViolationKind = {
  Undeclared: "undeclared",
  Stale: "stale",
  Duplicate: "duplicate",
  InvalidDeclaration: "invalid-declaration",
  MissingRationale: "missing-rationale",
  Misplaced: "misplaced",
  UndeclaredJob: "undeclared-job",
  StaleException: "stale-exception",
  DisconnectedGuard: "disconnected-guard",
} as const;
export type GuardPolicyViolationKind =
  (typeof GuardPolicyViolationKind)[keyof typeof GuardPolicyViolationKind];

export type GuardPolicyViolation = {
  kind: GuardPolicyViolationKind;
  id: string;
};

export type UncheckedDeclaration = {
  id: string;
  guardClass: unknown;
  guardTier: unknown;
  prevents?: unknown;
};

export type DeclarationInput = {
  present: readonly string[];
  declared: readonly UncheckedDeclaration[];
};

export type PlacementExceptionKey = {
  id: string;
  job: string;
};

export function placementExceptionKey(entry: PlacementExceptionKey): string {
  return `${entry.id} in job ${entry.job}`;
}

export type PlacementInput = {
  declared: readonly GuardDeclaration[];
  requiredJobs: readonly string[];
  exceptions: readonly PlacementExceptionKey[];
};

const GUARD_CLASSES: readonly unknown[] = Object.values(GuardClass);
const GUARD_TIERS: readonly unknown[] = Object.values(GuardTier);

export function findGuardDeclarationViolations(
  input: DeclarationInput
): GuardPolicyViolation[] {
  const violations: GuardPolicyViolation[] = [];
  const counts = new Map<string, number>();
  for (const declaration of input.declared) {
    counts.set(declaration.id, (counts.get(declaration.id) ?? 0) + 1);
  }

  for (const [id, count] of [...counts].sort()) {
    if (count > 1) {
      violations.push({ id, kind: GuardPolicyViolationKind.Duplicate });
    }
  }

  for (const declaration of [...input.declared].sort((a, b) =>
    a.id.localeCompare(b.id)
  )) {
    if (
      !(
        GUARD_CLASSES.includes(declaration.guardClass) &&
        GUARD_TIERS.includes(declaration.guardTier)
      )
    ) {
      violations.push({
        id: declaration.id,
        kind: GuardPolicyViolationKind.InvalidDeclaration,
      });
    }
    if (
      typeof declaration.prevents !== "string" ||
      declaration.prevents.trim() === ""
    ) {
      violations.push({
        id: declaration.id,
        kind: GuardPolicyViolationKind.MissingRationale,
      });
    }
  }

  const declaredIds = new Set(input.declared.map((entry) => entry.id));
  for (const id of [...new Set(input.present)].sort()) {
    if (!declaredIds.has(id)) {
      violations.push({ id, kind: GuardPolicyViolationKind.Undeclared });
    }
  }

  const present = new Set(input.present);
  for (const id of [...declaredIds].sort()) {
    if (!present.has(id)) {
      violations.push({ id, kind: GuardPolicyViolationKind.Stale });
    }
  }

  return violations;
}

export function findGuardPlacementViolations(
  input: PlacementInput
): GuardPolicyViolation[] {
  const required = new Set(input.requiredJobs);
  const excepted = new Set(input.exceptions.map(placementExceptionKey));
  const violations: GuardPolicyViolation[] = [];
  const misplaced = new Set<string>();

  for (const declaration of [...input.declared].sort((a, b) =>
    a.id.localeCompare(b.id)
  )) {
    const isLowClass =
      declaration.guardClass === GuardClass.Meta ||
      declaration.guardClass === GuardClass.Hygiene;
    if (!isLowClass) {
      continue;
    }
    for (const job of [...declaration.jobs].sort()) {
      if (!required.has(job)) {
        continue;
      }
      const key = placementExceptionKey({ id: declaration.id, job });
      misplaced.add(key);
      if (!excepted.has(key)) {
        violations.push({
          id: key,
          kind: GuardPolicyViolationKind.Misplaced,
        });
      }
    }
  }

  for (const key of [...excepted].sort()) {
    if (!misplaced.has(key)) {
      violations.push({
        id: key,
        kind: GuardPolicyViolationKind.StaleException,
      });
    }
  }

  return violations;
}

export type WiredGuardStep = {
  job: string;
  id: string;
};

export type JobCoverageInput = {
  declared: readonly GuardDeclaration[];
  wired: readonly WiredGuardStep[];
};

export function findJobCoverageViolations(
  input: JobCoverageInput
): GuardPolicyViolation[] {
  const declaredJobs = new Map<string, ReadonlySet<string>>();
  for (const declaration of input.declared) {
    declaredJobs.set(declaration.id, new Set(declaration.jobs));
  }

  const missing = new Set<string>();
  for (const step of input.wired) {
    if (declaredJobs.get(step.id)?.has(step.job) !== true) {
      missing.add(`${step.id} in job ${step.job}`);
    }
  }

  return [...missing].sort().map((id) => ({
    id,
    kind: GuardPolicyViolationKind.UndeclaredJob,
  }));
}

export function effectiveGuardClass(
  members: readonly GuardClass[]
): GuardClass {
  let winner: GuardClass = GuardClass.Meta;
  for (const member of members) {
    if (GUARD_CLASS_RANK[member] > GUARD_CLASS_RANK[winner]) {
      winner = member;
    }
  }
  return winner;
}

const LINT_SCRIPT_ENTRY_RE = /(scripts\/lint\/[\w.-]+\.ts)\b/;

export const CHECK_SCRIPT_PREFIX = "check:";

export function findCheckScriptWiringViolations(
  scripts: Readonly<Record<string, string>>,
  entryExists: (entry: string) => boolean
): GuardPolicyViolation[] {
  const violations: GuardPolicyViolation[] = [];
  for (const [name, command] of Object.entries(scripts)) {
    if (!name.startsWith(CHECK_SCRIPT_PREFIX)) {
      continue;
    }
    const id = name.slice(CHECK_SCRIPT_PREFIX.length);
    const expected = `scripts/lint/check-${id}.ts`;
    const entry = LINT_SCRIPT_ENTRY_RE.exec(command)?.[1];
    if (entry !== expected || !entryExists(expected)) {
      violations.push({
        id: name,
        kind: GuardPolicyViolationKind.DisconnectedGuard,
      });
    }
  }
  return violations.sort((left, right) => left.id.localeCompare(right.id));
}
