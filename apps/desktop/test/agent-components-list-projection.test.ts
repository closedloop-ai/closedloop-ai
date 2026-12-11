import {
  AgentComponentKind,
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import { expect, test } from "vitest";
import { z } from "zod";
import { agentComponentsPageDataLocal } from "../src/main/dashboard/agent-components-page-data-local.js";
import {
  type AgentComponentsReadPrisma,
  getAgentComponentDetailLocal,
} from "../src/main/dashboard/shared-agent-components-api.js";
import { insertComponent } from "./agent-components-test-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

test("list reads omit definition bodies while detail still reads the real definition", async () => {
  const fixture = await openTestPrisma();
  const content = "A captured agent definition.\n".repeat(4096);
  try {
    await insertComponent(fixture.prisma, {
      id: "list-projection",
      kind: AgentComponentKind.Subagent,
      key: "list-projection",
      externalId: "list-projection",
      content,
    });
    let bodyBytes = 0;
    const client = fixture.prisma.client;
    const measured: AgentComponentsReadPrisma = {
      client: new Proxy(client, {
        get(target, key, receiver) {
          if (key === "$queryRawUnsafe") {
            return async (...args: unknown[]) => {
              const rows: unknown = await Reflect.apply(
                target.$queryRawUnsafe,
                target,
                args
              );
              const inventory = inventoryBodiesSchema.safeParse(rows);
              if (inventory.success) {
                for (const row of inventory.data) {
                  bodyBytes += row.content?.length ?? 0;
                }
              }
              return rows;
            };
          }
          return Reflect.get(target, key, receiver);
        },
      }),
    };
    const page = await agentComponentsPageDataLocal(measured, {
      filters: {
        kinds: [],
        collaborators: [],
        sources: [],
        harnesses: [],
        search: "",
      },
      sortBy: AgentComponentSortKey.Name,
      sortDir: AgentComponentSortDir.Asc,
      page: 0,
      pageSize: 50,
      honestSource: false,
      dedupePluginRollups: true,
    });
    expect(page.filteredTotal).toBe(1);
    expect(page.items[0]?.name).toBe("list-projection");
    expect(bodyBytes).toBe(0);
    const detail = await getAgentComponentDetailLocal(
      measured,
      `${AgentComponentKind.Subagent}::list-projection`
    );
    expect(detail?.prompt).toBe(content);
    expect(bodyBytes).toBeGreaterThanOrEqual(content.length);
  } finally {
    await fixture.close();
  }
});

const inventoryBodiesSchema = z.array(
  z.object({ content: z.string().nullable() })
);
