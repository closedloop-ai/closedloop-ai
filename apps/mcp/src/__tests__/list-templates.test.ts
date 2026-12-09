import { DocumentType } from "@repo/api/src/types/document.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiClient } from "../api-client.js";
import { McpApiError } from "../api-error.js";
import { registerListTemplates } from "../tools/list-templates.js";
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from "../tools/tool-utils.js";
import {
  createToolHarnessWithMock,
  firstIssue,
  type PaginatedPayload,
  parseToolPayload,
  registeredInputSchema,
  registeredToolConfig,
  registeredToolName,
} from "./fixtures/tool-harness.js";

const TEMPLATE_ID = "019fab70-1b64-700a-9f59-e5ed36b238c4";
const OTHER_TEMPLATE_ID = "019fab70-1b64-700a-9f59-000000000002";

const apiClient = { get: vi.fn() };

const { handler, registerTool } = createToolHarnessWithMock(
  registerListTemplates,
  apiClient as unknown as ApiClient
);

const registeredName = registeredToolName(registerTool);
const registeredConfig = registeredToolConfig(registerTool);
const registeredSchema = registeredInputSchema(registerTool);

function templateRow(overrides: Record<string, unknown> = {}) {
  return {
    id: TEMPLATE_ID,
    title: "PRD Template",
    type: DocumentType.Template,
    templateForType: DocumentType.Prd,
    updatedAt: "2026-01-15T10:00:00.000Z",
    ...overrides,
  };
}

describe("list-templates tool registration", () => {
  it("registers the tool as list-templates", () => {
    expect(registeredName).toBe("list-templates");
  });

  it("says templates are internal and referenced by UUID", () => {
    expect(registeredConfig.description).toContain("UUID");
    expect(registeredConfig.description).toContain("no user-facing slug");
  });

  it("bounds limit to the shared page ceiling at both ends", () => {
    expect(
      registeredConfig.inputSchema.limit.safeParse(MAX_PAGE_LIMIT).success
    ).toBe(true);
    expect(
      firstIssue(registeredConfig.inputSchema.limit, MAX_PAGE_LIMIT + 1)?.code
    ).toBe("too_big");
    expect(firstIssue(registeredConfig.inputSchema.limit, 0)?.code).toBe(
      "too_small"
    );
  });

  it("rejects a fractional limit", () => {
    expect(firstIssue(registeredConfig.inputSchema.limit, 1.5)?.code).toBe(
      "invalid_type"
    );
  });

  it("floors offset at zero", () => {
    expect(registeredConfig.inputSchema.offset.safeParse(0).success).toBe(true);
    expect(firstIssue(registeredConfig.inputSchema.offset, -1)?.code).toBe(
      "too_small"
    );
  });

  it("rejects a fractional offset", () => {
    expect(firstIssue(registeredConfig.inputSchema.offset, 0.5)?.code).toBe(
      "invalid_type"
    );
  });

  it("accepts a call that supplies neither limit nor offset", () => {
    expect(registeredSchema.safeParse({}).success).toBe(true);
  });
});

describe("list-templates MCP tool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reads GET /templates with no query params even when paging is requested", async () => {
    apiClient.get.mockResolvedValue([templateRow()]);

    await handler({ limit: 5, offset: 2 });

    expect(apiClient.get).toHaveBeenCalledWith("/templates");
    expect(apiClient.get).toHaveBeenCalledTimes(1);
  });

  it("shapes each template down to the fields a caller picks one by", async () => {
    apiClient.get.mockResolvedValue([
      templateRow({
        latestVersionContent: "# Not for the list payload",
        organizationId: "org-1",
        projectId: "019fab70-1b64-700a-9f59-000000000009",
      }),
    ]);

    const payload = parseToolPayload(await handler({})) as PaginatedPayload;

    expect(payload.items).toEqual([
      {
        id: TEMPLATE_ID,
        title: "PRD Template",
        type: DocumentType.Template,
        templateForType: DocumentType.Prd,
        updatedAt: "2026-01-15T10:00:00.000Z",
      },
    ]);
  });

  it("returns null for a field the API omitted rather than inventing one", async () => {
    apiClient.get.mockResolvedValue([
      templateRow({ templateForType: undefined, title: null, type: 42 }),
    ]);

    const payload = parseToolPayload(await handler({})) as PaginatedPayload;

    expect(payload.items[0]).toEqual({
      id: TEMPLATE_ID,
      title: null,
      type: null,
      templateForType: null,
      updatedAt: "2026-01-15T10:00:00.000Z",
    });
  });

  it("defaults to the shared page limit when the caller omits one", async () => {
    apiClient.get.mockResolvedValue([templateRow()]);

    const payload = parseToolPayload(await handler({})) as PaginatedPayload;

    expect(payload.limit).toBe(DEFAULT_PAGE_LIMIT);
    expect(payload.offset).toBe(0);
  });

  it("slices the full list with the caller's limit and offset", async () => {
    apiClient.get.mockResolvedValue([
      templateRow(),
      templateRow({
        id: OTHER_TEMPLATE_ID,
        title: "Plan Template",
        templateForType: DocumentType.ImplementationPlan,
      }),
    ]);

    const payload = parseToolPayload(
      await handler({ limit: 1, offset: 1 })
    ) as PaginatedPayload;

    expect(payload.total).toBe(2);
    expect(payload.returned).toBe(1);
    expect(payload.hasMore).toBe(false);
    expect(payload.nextOffset).toBeNull();
    expect(payload.items.map((item) => item.id)).toEqual([OTHER_TEMPLATE_ID]);
  });

  it("advances nextOffset when the page stops short of the end", async () => {
    apiClient.get.mockResolvedValue([
      templateRow(),
      templateRow({ id: OTHER_TEMPLATE_ID }),
    ]);

    const payload = parseToolPayload(
      await handler({ limit: 1 })
    ) as PaginatedPayload;

    expect(payload.hasMore).toBe(true);
    expect(payload.nextOffset).toBe(1);
  });

  it("returns an empty page for an org with no templates", async () => {
    apiClient.get.mockResolvedValue([]);

    const payload = parseToolPayload(await handler({})) as PaginatedPayload;

    expect(payload.total).toBe(0);
    expect(payload.returned).toBe(0);
    expect(payload.hasMore).toBe(false);
    expect(payload.items).toEqual([]);
  });

  it("accepts a { data: [] } envelope from a version-skewed server", async () => {
    apiClient.get.mockResolvedValue({ data: [templateRow()] });

    const payload = parseToolPayload(await handler({})) as PaginatedPayload;

    expect(payload.total).toBe(1);
    expect(payload.items[0]?.id).toBe(TEMPLATE_ID);
  });

  it("errors instead of reporting no templates when the payload is not a list", async () => {
    apiClient.get.mockResolvedValue({ templates: [templateRow()] });

    const result = await handler({});

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Expected array response");
  });

  it("surfaces an API failure as an error result instead of a false success", async () => {
    apiClient.get.mockRejectedValue(new Error("boom"));

    const result = await handler({});

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("boom");
  });

  it("passes an API 404 through as an error result, not an empty list", async () => {
    apiClient.get.mockRejectedValue(
      new McpApiError("Template not found", { status: 404 })
    );

    const result = await handler({});

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Template not found");
  });
});
