import assert from "node:assert/strict";
import { test } from "vitest";
import {
  listAgentComponentsLocal,
  listAgentComponentsLocalWithLocPerDollarFold,
} from "../src/main/dashboard/shared-agent-components-api.js";
import { insertComponent } from "./agent-components-test-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

test("the IPC inventory response carries no functions", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-clone",
      kind: "subagent",
      externalId: "ext-clone",
      key: "clone-check",
    });

    const result = await listAgentComponentsLocal(prisma, {});

    assert.doesNotThrow(() => structuredClone(result));
    assert.equal(
      Object.hasOwn(result as object, "foldLocPerDollar"),
      false,
      "the IPC response must not carry the LOC/$ fold"
    );
  } finally {
    await close();
  }
});

test("the in-process reader still exposes the LOC/$ fold", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-fold",
      kind: "subagent",
      externalId: "ext-fold",
      key: "fold-check",
    });

    const withFold = await listAgentComponentsLocalWithLocPerDollarFold(
      prisma,
      {}
    );

    assert.equal(typeof withFold.foldLocPerDollar, "function");
  } finally {
    await close();
  }
});
