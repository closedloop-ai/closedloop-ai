import assert from "node:assert/strict";
import { test } from "vitest";
import { normalizeRepoFullName } from "../src/main/enrichment/git-exec.js";

test("normalizeRepoFullName: SSH URL with .git suffix", () => {
  assert.equal(
    normalizeRepoFullName("git@github.com:org/repo.git"),
    "org/repo"
  );
});

test("normalizeRepoFullName: SSH URL without .git suffix", () => {
  assert.equal(normalizeRepoFullName("git@github.com:org/repo"), "org/repo");
});

test("normalizeRepoFullName: HTTPS URL with .git suffix", () => {
  assert.equal(
    normalizeRepoFullName("https://github.com/org/repo.git"),
    "org/repo"
  );
});

test("normalizeRepoFullName: HTTPS URL without .git suffix", () => {
  assert.equal(
    normalizeRepoFullName("https://github.com/org/repo"),
    "org/repo"
  );
});

test("normalizeRepoFullName: lowercases the result", () => {
  assert.equal(
    normalizeRepoFullName("git@github.com:OrgName/RepoName.git"),
    "orgname/reponame"
  );
});

test("normalizeRepoFullName: SSH URL with port-style colon separator", () => {
  assert.equal(
    normalizeRepoFullName("ssh://git@github.com/org/repo.git"),
    "org/repo"
  );
});

test("normalizeRepoFullName: returns null for non-URL non-SSH string", () => {
  assert.equal(normalizeRepoFullName("notaurl"), null);
});

test("normalizeRepoFullName: returns null for GitLab HTTPS remote", () => {
  assert.equal(normalizeRepoFullName("https://gitlab.com/org/repo.git"), null);
});

test("normalizeRepoFullName: returns null for Bitbucket HTTPS remote", () => {
  assert.equal(
    normalizeRepoFullName("https://bitbucket.org/org/repo.git"),
    null
  );
});

test("normalizeRepoFullName: returns null for self-hosted SSH remote", () => {
  assert.equal(normalizeRepoFullName("git@git.example.com:org/repo.git"), null);
});

test("normalizeRepoFullName: returns null for GitHub Enterprise host", () => {
  assert.equal(
    normalizeRepoFullName("https://github.example.com/org/repo.git"),
    null
  );
});
