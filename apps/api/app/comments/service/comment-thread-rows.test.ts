import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  Prisma: { JsonNull: Symbol("JsonNull") },
  withDb: vi.fn(),
}));

import { textBody } from "../mention-body";
import { loadCommentAuthors } from "./comment-thread-rows";

const ORG_ID = "org-1";

function user(id: string) {
  return { id, firstName: id, lastName: null, email: `${id}@x.dev` };
}

describe("loadCommentAuthors", () => {
  it("loads authors, resolvers and mentioned members in one org-scoped query, once each", async () => {
    const findMany = vi.fn(({ where }: { where: { id: { in: string[] } } }) =>
      Promise.resolve(
        where.id.in.map((id) => ({ ...user(id), avatarUrl: null }))
      )
    );

    const authors = await loadCommentAuthors(
      { user: { findMany } } as never,
      ORG_ID,
      [
        {
          resolvedById: "resolver",
          comments: [
            { authorId: "author", body: textBody("@m1 @m2", ["m1", "m2"]) },
            { authorId: "m1", body: textBody("no mentions") },
          ],
        },
        {
          resolvedById: null,
          comments: [{ authorId: "author", body: { version: 1, content: [] } }],
        },
      ]
    );

    expect(findMany).toHaveBeenCalledTimes(1);
    const [query] = findMany.mock.calls[0] ?? [];
    expect(query?.where).toMatchObject({ organizationId: ORG_ID });
    expect([...(query?.where.id.in ?? [])].sort()).toEqual([
      "author",
      "m1",
      "m2",
      "resolver",
    ]);
    expect([...authors.keys()].sort()).toEqual([
      "author",
      "m1",
      "m2",
      "resolver",
    ]);
  });

  it("skips the query when the rows name nobody", async () => {
    const findMany = vi.fn().mockResolvedValue([]);

    const authors = await loadCommentAuthors(
      { user: { findMany } } as never,
      ORG_ID,
      [{ resolvedById: null, comments: [] }]
    );

    expect(findMany).not.toHaveBeenCalled();
    expect(authors.size).toBe(0);
  });
});
