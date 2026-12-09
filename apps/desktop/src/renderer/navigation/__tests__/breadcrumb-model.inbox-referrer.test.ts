import { describe, expect, it } from "vitest";
import { buildBreadcrumbs } from "../breadcrumb-model";
import { hrefForNavId, NavId } from "../route-table";

const BASE_ARGS = {
  detailSessionId: null as string | null,
  detailBranchId: null as string | null,
  detailAgentSlug: null as string | null,
  detailTitle: "Find the secret" as string | null,
  detailTitleSettled: true,
  navId: NavId.Sessions,
  sessionsListHref: "/sessions",
  branchBackHref: "/branches",
  branchBackLabel: "Branches" as const,
  agentsListHref: "/agents",
};

describe("buildBreadcrumbs opened from the Inbox", () => {
  it("makes the Inbox the parent of a session, branch or document detail", () => {
    for (const detail of [
      { detailSessionId: "s1" },
      { detailBranchId: "b1" },
      { detailDocumentSlug: "DOC-1" },
    ]) {
      expect(
        buildBreadcrumbs({ ...BASE_ARGS, ...detail, fromInbox: true })
      ).toEqual([
        { label: "Inbox", href: hrefForNavId(NavId.Inbox) },
        expect.objectContaining({ label: "Find the secret" }),
      ]);
    }
  });

  it("keeps the list as the parent when it was not opened from the Inbox", () => {
    const [parent] = buildBreadcrumbs({ ...BASE_ARGS, detailSessionId: "s1" });

    expect(parent).toEqual({ label: "Sessions", href: "/sessions" });
  });
});
