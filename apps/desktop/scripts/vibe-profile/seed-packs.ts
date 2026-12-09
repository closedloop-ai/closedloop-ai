import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SqliteAgentDatabase } from "../../src/main/database/sqlite.js";
import { runPackScanPostSteps } from "../../src/main/packs/pack-scan-post-steps.js";
import { runPackScanner } from "../../src/main/packs/pack-scanner.js";

type PackSkill = { readonly name: string; readonly description: string };

const GSTACK_SKILLS: readonly PackSkill[] = [
  {
    name: "plan-ceo-review",
    description: "Founder-mode review of a plan before any code is written.",
  },
  {
    name: "plan-eng-review",
    description:
      "Engineering-manager review of architecture, data flow and edge cases.",
  },
  {
    name: "review",
    description: "Pre-landing review of the current branch's diff.",
  },
  {
    name: "ship",
    description: "Sync main, run tests, bump the version and open the PR.",
  },
  {
    name: "qa",
    description: "Exercise the running app in a browser and report what broke.",
  },
  {
    name: "retro",
    description: "Weekly engineering retrospective from commit history.",
  },
];
const BMAD_SKILLS: readonly PackSkill[] = [
  {
    name: "bmad-analyst",
    description: "Turn a raw idea into a project brief.",
  },
  {
    name: "bmad-pm",
    description: "Draft a PRD with epics and stories from the brief.",
  },
  {
    name: "bmad-architect",
    description: "Produce the architecture document for the PRD.",
  },
  {
    name: "bmad-dev",
    description:
      "Implement one story at a time against its acceptance criteria.",
  },
];

const GSTACK_VERSION = "1.40.0.0";
const BMAD_VERSION = "6.0.0";
export type PackSeedCounts = {
  readonly packs: number;
  readonly skills: number;
};

export async function seedPacks(
  db: SqliteAgentDatabase,
  homes: { claudeHome: string; codexHome: string }
): Promise<PackSeedCounts> {
  writeGstackInstall(homes.claudeHome, homes.codexHome);
  writeBmadInstall(homes.claudeHome);
  const scan = await runPackScanner(db.prisma);
  await runPackScanPostSteps(db.prisma);
  if (!(scan.scopes.gstack && scan.scopes.bmad)) {
    throw new Error(
      `pack scanner failed a scope: ${JSON.stringify(scan.scopes)}`
    );
  }
  return {
    packs: scan.gstack.installs + scan.bmad.installs,
    skills: scan.gstack.skills + scan.bmad.skills,
  };
}

function writeGstackInstall(claudeHome: string, codexHome: string): void {
  const root = path.join(claudeHome, "skills", "gstack");
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, "VERSION"), `${GSTACK_VERSION}\n`);
  for (const skill of GSTACK_SKILLS) {
    writeSkill(path.join(root, skill.name), skill);
  }
  initGitRemote(root, "https://github.com/garrytan/gstack.git");
  const codexSkills = path.join(codexHome, "skills");
  mkdirSync(codexSkills, { recursive: true });
  for (const skill of GSTACK_SKILLS) {
    symlinkSync(
      path.join(root, skill.name),
      path.join(codexSkills, `gstack-${skill.name}`),
      "dir"
    );
  }
}

function writeBmadInstall(claudeHome: string): void {
  const root = path.join(claudeHome, "skills", "bmad-method");
  mkdirSync(path.join(root, ".claude-plugin"), { recursive: true });
  writeFileSync(
    path.join(root, ".claude-plugin", "marketplace.json"),
    `${JSON.stringify({ name: "bmad-method", version: BMAD_VERSION }, null, 2)}\n`
  );
  for (const skill of BMAD_SKILLS) {
    writeSkill(path.join(root, "skills", skill.name), skill);
  }
  initGitRemote(root, "https://github.com/bmad-code-org/BMAD-METHOD.git");
}

function writeSkill(dir: string, skill: PackSkill): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "SKILL.md"),
    `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\n# ${skill.name}\n\n${skill.description}\n`
  );
}

function initGitRemote(dir: string, remoteUrl: string): void {
  for (const args of [
    ["init", "-q"],
    ["remote", "add", "origin", remoteUrl],
  ]) {
    const result = spawnSync("git", ["-C", dir, ...args], { stdio: "ignore" });
    if (result.status !== 0) {
      throw new Error(`git ${args.join(" ")} failed in ${dir}`);
    }
  }
}
