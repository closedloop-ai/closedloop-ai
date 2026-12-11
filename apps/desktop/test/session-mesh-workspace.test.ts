import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SESSION_MESH_NO_REPOSITORY } from "@repo/api/src/types/session-mesh";
import { expect, it, vi } from "vitest";
import { resolveSessionMeshWorkspace } from "../src/main/session-mesh/session-mesh-workspace.js";

vi.mock("../src/server/shell-path.js", () => ({
  getShellPath: () => Promise.resolve(process.env.PATH ?? ""),
}));

it("captures real git branch lineage and omits it for a detached HEAD", async () => {
  const directory = fixtureRepository("feature/session-mesh");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", directory, ...args], {
      encoding: "utf8",
    }).trim();
  const branch = await resolveSessionMeshWorkspace(directory, "src/service.ts");
  expect(branch).toMatchObject({
    repository: "example.test/org/repo",
    branch: "feature/session-mesh",
    paths: ["src/service.ts"],
  });
  expect(branch.revision).toBe(git("rev-parse", "HEAD"));
  const nested = path.join(directory, "nested");
  mkdirSync(nested);
  expect(
    (await resolveSessionMeshWorkspace(nested, "../src/service.ts")).paths
  ).toEqual(["src/service.ts"]);
  git("checkout", "--detach", "HEAD");
  const detached = await resolveSessionMeshWorkspace(directory);
  expect(detached.repository).toBe(branch.repository);
  expect(detached.revision).toBe(branch.revision);
  expect(detached).not.toHaveProperty("branch");
});

function fixtureRepository(branch: string): string {
  const directory = mkdtempSync(path.join(os.tmpdir(), "mesh-workspace-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", directory, ...args], {
      encoding: "utf8",
    }).trim();
  git("init", "-b", branch);
  git(
    "-c",
    "user.name=Mesh Test",
    "-c",
    "user.email=mesh@example.test",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--allow-empty",
    "-m",
    "fixture"
  );
  git("remote", "add", "origin", "git@example.test:org/repo.git");
  return directory;
}

it("reports the branch origin/HEAD points at as the default branch, and none for a clone without origin/HEAD (ISS-14107 AC-27)", async () => {
  const directory = fixtureRepository("feature/session-mesh");
  expect(await resolveSessionMeshWorkspace(directory)).not.toHaveProperty(
    "defaultBranch"
  );
  execFileSync(
    "git",
    [
      "-C",
      directory,
      "symbolic-ref",
      "refs/remotes/origin/HEAD",
      "refs/remotes/origin/trunk",
    ],
    { encoding: "utf8" }
  );
  expect(await resolveSessionMeshWorkspace(directory)).toMatchObject({
    branch: "feature/session-mesh",
    defaultBranch: "trunk",
  });
});

it.each([
  [
    "a directory that is not a git repository",
    () => mkdtempSync(path.join(os.tmpdir(), "mesh-plain-")),
  ],
  [
    "a repository with no origin remote",
    () => {
      const directory = fixtureRepository("main");
      execFileSync("git", ["-C", directory, "remote", "remove", "origin"]);
      return directory;
    },
  ],
  [
    "a repository with no commit yet",
    () => {
      const directory = mkdtempSync(path.join(os.tmpdir(), "mesh-empty-"));
      execFileSync("git", ["-C", directory, "init", "-b", "main"]);
      execFileSync("git", [
        "-C",
        directory,
        "remote",
        "add",
        "origin",
        "git@example.test:org/repo.git",
      ]);
      return directory;
    },
  ],
])(
  "AC-30 resolves %s to the unversioned workspace, with nothing to route by",
  async (_name, make) => {
    expect(await resolveSessionMeshWorkspace(make(), "src/a.ts")).toEqual({
      repository: SESSION_MESH_NO_REPOSITORY,
      revision: SESSION_MESH_NO_REPOSITORY,
      paths: [],
      symbols: [],
    });
  }
);

it("AC-30 still fails to resolve when git itself cannot run, which is not an answer about the directory", async () => {
  const directory = fixtureRepository("main");
  const original = process.env.PATH;
  process.env.PATH = "";
  try {
    await expect(resolveSessionMeshWorkspace(directory)).rejects.toThrow();
  } finally {
    process.env.PATH = original;
  }
});

it("carries the branch ticket slug as a routable presence symbol", async () => {
  const workspace = await resolveSessionMeshWorkspace(
    fixtureRepository("fix/iss-11729-right-size"),
    "src/service.ts"
  );
  expect(workspace.symbols).toEqual(["ISS-11729"]);
});

it("publishes an empty symbol list rather than guessing one", async () => {
  expect(
    (await resolveSessionMeshWorkspace(fixtureRepository("feat/no-slug-here")))
      .symbols
  ).toEqual([]);
  const detachable = fixtureRepository("fix/iss-11729-detached");
  execFileSync("git", ["-C", detachable, "checkout", "--detach", "HEAD"], {
    encoding: "utf8",
  });
  const detached = await resolveSessionMeshWorkspace(detachable);
  expect(detached).not.toHaveProperty("branch");
  expect(detached.symbols).toEqual([]);
});
