import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findDocumentsQueryValidator } from "@/app/documents/document-list-validators";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const openApiPath = path.join(
  repoRoot,
  "apps/web/content/docs/api-reference/openapi.json"
);

type DocumentedParameter = {
  name: string;
  in: string;
  schema?: { type?: string; minimum?: number; maximum?: number };
};

function documentedOffset(): DocumentedParameter {
  const spec = JSON.parse(readFileSync(openApiPath, "utf8")) as {
    paths: Record<
      string,
      Record<string, { parameters?: DocumentedParameter[] }>
    >;
  };
  const parameter = spec.paths["/documents"].get.parameters?.find(
    (p) => p.name === "offset" && p.in === "query"
  );
  if (!parameter) {
    throw new Error('GET /documents does not document an "offset" parameter');
  }
  return parameter;
}

function validatorAcceptsOffset(offset: number): boolean {
  return findDocumentsQueryValidator.safeParse({
    limit: "1",
    offset: String(offset),
  }).success;
}

describe("openapi GET /documents offset", () => {
  it("documents the floor the validator enforces", () => {
    expect(validatorAcceptsOffset(0)).toBe(true);
    expect(validatorAcceptsOffset(-1)).toBe(false);
    expect(documentedOffset().schema?.minimum).toBe(0);
  });

  it("declares exactly the maximum the validator enforces", () => {
    expect(documentedOffset().schema?.maximum).toBe(validatorMaximumOffset());
  });
});

function validatorMaximumOffset(): number | undefined {
  if (validatorAcceptsOffset(Number.MAX_SAFE_INTEGER)) {
    return;
  }
  let accepted = 0;
  let rejected = Number.MAX_SAFE_INTEGER;
  while (rejected - accepted > 1) {
    const probe = accepted + Math.floor((rejected - accepted) / 2);
    if (validatorAcceptsOffset(probe)) {
      accepted = probe;
    } else {
      rejected = probe;
    }
  }
  return accepted;
}
