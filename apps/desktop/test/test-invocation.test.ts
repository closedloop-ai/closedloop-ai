import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  packageBinaryName,
  splitSegments,
  stripHeredocBodies,
} from "../src/main/collectors/evidence/command-tokens.js";
import { isTestInvocation } from "../src/main/collectors/evidence/test-invocation.js";

describe("FEA-4010 (AA-09): test invocation detection", () => {
  test("a runner named in ARGUMENT position is not a test run", () => {
    for (const command of [
      "which pytest",
      "ls .venv/bin/pytest",
      "cat vitest.config.mts",
      "cat examples/demo-app/pytest.ini",
      "wc -l apps/desktop/test/attribution.test.ts",
      "grep -n 'setupFiles' apps/app/vitest.config.mts",
      "nl -ba scripts/deploy/boundary.test.ts",
      "find . -name '*.test.ts'",
    ]) {
      assert.equal(isTestInvocation(command), false, command);
    }
  });

  test("a runner named inside QUOTED text is text being searched for", () => {
    assert.equal(
      isTestInvocation('rg -n "tsx --test|pnpm .*test" justfile package.json'),
      false
    );
    assert.equal(isTestInvocation('grep -r "vitest" src/'), false);
  });

  test("a HEREDOC body is prose, not commands", () => {
    const command = [
      "cat > /tmp/pr-body.md <<'EOF'",
      "## Test plan",
      "- `npx tsx --test apps/desktop/test/collectors-parsers.test.ts` — passes.",
      "- `pnpm test` — green.",
      "EOF",
    ].join("\n");
    assert.equal(isTestInvocation(command), false);
  });

  test("writing a test FILE is not running one", () => {
    const command = [
      "cat > /tmp/test-fs-mock.ts << 'EOF'",
      'import { vi } from "vitest";',
      "EOF",
    ].join("\n");
    assert.equal(isTestInvocation(command), false);
  });

  test("the POSIX `test` builtin is not a test runner", () => {
    assert.equal(isTestInvocation("test -f plugins/helpers.py && pwd"), false);
    assert.equal(
      isTestInvocation('test -f "$HOME/.claude/x" && echo OK'),
      false
    );
    assert.equal(isTestInvocation("pnpm test"), true);
  });

  test("dedicated runners in head position are test runs", () => {
    for (const command of [
      "vitest run packages/app/lib/__tests__/derivations.test.ts",
      "pytest plugins/tools/python -q",
      "jest --coverage",
      "mocha spec/",
    ]) {
      assert.equal(isTestInvocation(command), true, command);
    }
  });

  test("a package-manager-installed binary resolves by its published name", () => {
    assert.equal(isTestInvocation(".venv/bin/pytest plugins/tools -q"), true);
    assert.equal(isTestInvocation("./node_modules/.bin/vitest run"), true);
    assert.equal(isTestInvocation("vendor/bin/phpunit tests/"), true);
    assert.equal(isTestInvocation("./tools/pytest something"), false);
  });

  test("task runners resolve through their operation word", () => {
    for (const command of [
      "pnpm test",
      "pnpm -C apps/desktop test",
      "npm run test",
      "npm run test:unit",
      "yarn test",
      "pnpm turbo test --filter=app",
      "turbo run test",
      "nx test my-lib",
      "pnpm test:node",
      "pnpm -C apps/desktop test:node",
      "yarn test:e2e",
    ]) {
      assert.equal(isTestInvocation(command), true, command);
    }
    assert.equal(isTestInvocation("pnpm -C apps/desktop lint:fix"), false);
  });

  test("task runners DELEGATE to the program they invoke", () => {
    for (const command of [
      "pnpm exec vitest run src/",
      "pnpm -C apps/desktop exec tsx --test test/contract.test.ts",
      "npx vitest run",
      "python3 -m pytest tests/",
    ]) {
      assert.equal(isTestInvocation(command), true, command);
    }
    assert.equal(
      isTestInvocation("npx biome check apps/app/lib/__tests__/repos.test.ts"),
      false
    );
    assert.equal(
      isTestInvocation("pnpm exec ultracite check lib/__tests__/repos.test.ts"),
      false
    );
    assert.equal(isTestInvocation("pnpm -C apps/desktop lint"), false);
  });

  test("a runtime's built-in runner is selected by flag", () => {
    assert.equal(isTestInvocation("node --test scripts/__tests__/"), true);
    assert.equal(
      isTestInvocation("npx tsx --test --test-concurrency=1 test/db.test.ts"),
      true
    );
    assert.equal(isTestInvocation("node scripts/build.mjs"), false);
    assert.equal(isTestInvocation("tsx scripts/derive.ts"), false);
    assert.equal(isTestInvocation("node scripts/release.mjs -- --test"), false);
  });

  test("a runner asked to ENUMERATE its tests ran none of them", () => {
    for (const command of [
      "vitest list",
      "jest --listTests",
      "mocha --dry-run test/",
      "pytest --collect-only",
      "pytest --co -q",
      "tox --listenvs",
      "rspec --dry-run",
      "cucumber --dry-run",
      "phpunit --list-tests",
      "ctest -N",
      "ctest --show-only",
      "go test -list .",
      "cargo nextest list",
      "dotnet test --list-tests",
      "npx vitest list",
      "pnpm exec jest --listTests",
      "pnpm -C apps/desktop exec pytest --collect-only",
    ]) {
      assert.equal(isTestInvocation(command), false, command);
    }
  });

  test("a collection FLAG does not disarm the runs it sits beside", () => {
    for (const command of [
      "vitest --run",
      "jest",
      "pytest -q",
      "ctest",
      "go test ./...",
      "rspec spec/models",
      "pytest -- --collect-only",
    ]) {
      assert.equal(isTestInvocation(command), true, command);
    }
  });

  test("a separator the shell would not act on is not a separator", () => {
    assert.equal(isTestInvocation(String.raw`echo ok \; pnpm test`), false);
    assert.deepEqual(
      splitSegments(String.raw`find . -exec rm {} \; && echo done`),
      [String.raw`find . -exec rm {} \; `, " echo done"]
    );
    assert.equal(isTestInvocation("echo ok # && pnpm test"), false);
    assert.equal(isTestInvocation("echo ok;# pnpm test"), false);
    assert.equal(isTestInvocation("echo ok&&# pnpm test"), false);
    assert.equal(isTestInvocation("echo ok|# pnpm test"), false);
    assert.equal(isTestInvocation("echo a#b && pnpm test"), true);
    assert.equal(isTestInvocation("echo $# && pnpm test"), true);
    assert.equal(isTestInvocation(`echo 'a # b' && pnpm test`), true);
    assert.equal(
      isTestInvocation(String.raw`find . -exec grep -l x {} \; ; pnpm test`),
      true
    );
    assert.deepEqual(splitSegments("pnpm test 2>&1"), ["pnpm test 2>&1"]);
  });

  test("runtime options end at the ENTRY POINT", () => {
    assert.equal(isTestInvocation("node script.mjs --test"), false);
    assert.equal(isTestInvocation("tsx cli.ts --test"), false);
    assert.equal(isTestInvocation("node - --test"), false);
    assert.equal(isTestInvocation("cat s.mjs | node - --test"), false);
    assert.equal(isTestInvocation(`node -e "require('./x')" --test`), false);
    assert.equal(isTestInvocation(`node -p "1" --test`), false);
    assert.equal(isTestInvocation("node --test script.mjs"), true);
    assert.equal(isTestInvocation("node --test"), true);
    assert.equal(
      isTestInvocation("node --import ./reg.mjs --test test/a.test.ts"),
      true
    );
  });

  test("a delegated operand is a PROGRAM, not a task name", () => {
    assert.equal(isTestInvocation("pnpm run test"), true);
    assert.equal(isTestInvocation("pnpm exec test"), false);
    assert.equal(isTestInvocation("pnpm dlx test"), false);
    assert.equal(isTestInvocation("python test"), false);
    assert.equal(isTestInvocation("python3 test"), false);
    assert.equal(isTestInvocation("pnpm exec vitest run"), true);
    assert.equal(isTestInvocation("python3 -m pytest tests/"), true);
  });

  test("a project-qualified task resolves to its terminal name", () => {
    assert.equal(isTestInvocation("gradle :app:test"), true);
    assert.equal(isTestInvocation("gradle :app:check"), true);
    assert.equal(isTestInvocation("sbt core/test"), true);
    assert.equal(isTestInvocation("gradle :app:build"), false);
    assert.equal(isTestInvocation("pnpm test:node"), true);
    assert.equal(isTestInvocation("pnpm lint:fix"), false);
  });

  test("a task name is scoped to the head that gives it meaning", () => {
    assert.equal(isTestInvocation("gradle check"), true);
    assert.equal(isTestInvocation("cargo check"), false);
    assert.equal(isTestInvocation("mvn verify"), true);
    assert.equal(isTestInvocation("cargo build"), false);
  });

  test("an unrecognized WRAPPER is scanned past structurally", () => {
    assert.equal(isTestInvocation("rtk pnpm -C apps/desktop test"), true);
    assert.equal(isTestInvocation("someproxy vitest run"), true);
    assert.equal(isTestInvocation("sudo -E pytest tests/"), true);
  });

  test("a recognized command CONSUMES its arguments, ending the scan", () => {
    assert.equal(isTestInvocation("rtk ls .venv/bin/pytest"), false);
    assert.equal(isTestInvocation("cat node_modules/.bin/vitest"), false);
  });

  test("any segment running tests makes the line a test run", () => {
    assert.equal(isTestInvocation("pnpm build && pnpm test"), true);
    assert.equal(isTestInvocation("cd apps/desktop && pytest -q"), true);
    assert.equal(isTestInvocation("pnpm lint && pnpm typecheck"), false);
  });

  test("a positional argument that merely mentions tests is not an operation", () => {
    assert.equal(isTestInvocation("pnpm add test-helpers"), false);
    assert.equal(isTestInvocation("npm install jest --save-dev"), false);
    assert.equal(isTestInvocation("git commit -m 'fix jest flake'"), false);
  });

  test("generality: stacks this repo is not written in", () => {
    for (const command of [
      "bundle exec rspec spec/models",
      "go test ./...",
      "cargo test --workspace",
      "dotnet test",
      "mix test",
      "swift test",
      "mvn test",
      "rake spec",
      "make check",
      "deno test --allow-read",
      "flutter test",
    ]) {
      assert.equal(isTestInvocation(command), true, command);
    }
  });

  test("empty and whitespace input is not a test run", () => {
    assert.equal(isTestInvocation(""), false);
    assert.equal(isTestInvocation("   "), false);
  });
});

describe("FEA-4010 (AA-09): shared command lexing", () => {
  test("stripHeredocBodies keeps the opening line and drops the body", () => {
    const stripped = stripHeredocBodies(
      ["cat > out.md <<'EOF'", "rm -rf /", "EOF", "echo done"].join("\n")
    );
    assert.equal(stripped.includes("rm -rf /"), false);
    assert.equal(stripped.includes("cat > out.md"), true);
    assert.equal(stripped.includes("echo done"), true);
  });

  test("an UNTERMINATED heredoc drops everything after it", () => {
    const stripped = stripHeredocBodies(
      ["cat > out.md <<'EOF'", "some prose", "pnpm test"].join("\n")
    );
    assert.equal(stripped.includes("pnpm test"), false);
  });

  test("a here-STRING is an argument, not a body", () => {
    const command = "grep foo <<< 'haystack'";
    assert.equal(stripHeredocBodies(command), command);
  });

  test("a here-STRING does not swallow the lines after it", () => {
    const command = ["grep foo <<< 'haystack'", "pnpm test"].join("\n");
    assert.equal(stripHeredocBodies(command), command);
    assert.equal(isTestInvocation(command), true);
  });

  test("a line with no heredoc is returned unchanged", () => {
    const command = "pnpm test && echo ok";
    assert.equal(stripHeredocBodies(command), command);
  });

  test("stripping is IDEMPOTENT", () => {
    const command = [
      "cat > out.md <<'EOF'",
      "Test plan: ran the suite.",
      "EOF",
      "pnpm test",
    ].join("\n");
    const once = stripHeredocBodies(command);
    assert.equal(once.includes("pnpm test"), true);
    assert.equal(stripHeredocBodies(once), once);
    assert.equal(isTestInvocation(once), true);
  });

  test("packageBinaryName resolves only package-manager bin directories", () => {
    assert.equal(packageBinaryName("node_modules/.bin/vitest"), "vitest");
    assert.equal(packageBinaryName(".venv/bin/pytest"), "pytest");
    assert.equal(packageBinaryName("vendor/bin/phpunit"), "phpunit");
    assert.equal(packageBinaryName("./tools/pytest"), null);
    assert.equal(packageBinaryName("pytest"), null);
  });
});
