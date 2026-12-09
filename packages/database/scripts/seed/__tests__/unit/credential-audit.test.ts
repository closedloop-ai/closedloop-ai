import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { getLineNumber } from "./test-utils";

const SCRIPTS_DIR = resolve(import.meta.dirname, "../../../");
const SEED_DIR = join(SCRIPTS_DIR, "seed");

function getSeedSourceFiles(): string[] {
  const files: string[] = [];

  for (const entry of readdirSync(SCRIPTS_DIR, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(join(SCRIPTS_DIR, entry.name));
    }
  }

  function walkSeedDir(dir: string): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "__tests__") {
        continue;
      }
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        walkSeedDir(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".ts")) {
        files.push(fullPath);
      }
    }
  }

  walkSeedDir(SEED_DIR);
  return files;
}

type CredentialPattern = {
  label: string;
  pattern: RegExp;
};

const CREDENTIAL_PATTERNS: CredentialPattern[] = [
  {
    label: "Stripe live secret key (sk_live_)",
    pattern: /sk_live_[A-Za-z0-9]{20,}/,
  },
  {
    label: "Stripe live publishable key (pk_live_)",
    pattern: /pk_live_[A-Za-z0-9]{20,}/,
  },
  {
    label: "Stripe test secret key (sk_test_)",
    pattern: /sk_test_[A-Za-z0-9]{20,}/,
  },
  {
    label: "Stripe test publishable key (pk_test_)",
    pattern: /pk_test_[A-Za-z0-9]{20,}/,
  },
  {
    label: "Clerk secret key (clerk_sk_)",
    pattern: /clerk_sk_[A-Za-z0-9_-]{20,}/,
  },
  {
    label: "AWS access key ID (AKIA…)",
    pattern: /AKIA[A-Z0-9]{16}/,
  },
  {
    label: "Base64-encoded JWT token (three-segment base64url)",
    pattern: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  },
  {
    label: "Raw email address at non-placeholder domain",
    pattern:
      /(?<![a-zA-Z0-9._%+-])(?!seed-|test-)[a-zA-Z0-9._%+-]+@(?!example\.com|example\.org|test\.com|test\.org)[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/,
  },
  {
    label: "Hardcoded non-placeholder password in connection string",
    pattern:
      /postgresql:\/\/[^:]+:(?!seed|test|placeholder|example|pass|password|dummy|fake|x{3,}|\*{3,})[A-Za-z0-9!@#$%^&*()\-_=+]{8,}@/,
  },
  {
    label: "High-entropy string assigned to a credential-named field",
    pattern:
      /(key|token|secret|password|credential)\s*[:=]\s*["'`](?!.*(?:placeholder|seed|test|example|dummy|fake|redact))[A-Za-z0-9+/]{32,}["'`]/i,
  },
];

describe("credential-audit — seed source files contain no real credentials", () => {
  const seedFiles = getSeedSourceFiles();

  it("finds at least one seed source file to scan", () => {
    expect(seedFiles.length).toBeGreaterThan(0);
  });

  it("lists the seed files that will be scanned (informational)", () => {
    const names = seedFiles.map((f) => f.split("/").at(-1));
    expect(names).toBeDefined();
  });

  for (const credPattern of CREDENTIAL_PATTERNS) {
    describe(`pattern: ${credPattern.label}`, () => {
      for (const filePath of seedFiles) {
        it(`${filePath.split("/").at(-1)} does not contain a match`, () => {
          const content = readFileSync(filePath, "utf-8");
          const match = credPattern.pattern.exec(content);

          if (match !== null) {
            const lineNumber = getLineNumber(content, match.index);
            expect.fail(
              `Credential pattern "${credPattern.label}" matched in ${filePath}:${lineNumber}\n` +
                `  Matched text: ${JSON.stringify(match[0])}\n` +
                "  If this is a safe placeholder, update the pattern exclusion list in credential-audit.test.ts."
            );
          }

          expect(match).toBeNull();
        });
      }
    });
  }
});
