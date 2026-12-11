import { afterEach, expect, test, vi } from "vitest";

const DUPLICATED_SLUG = "same-slug-twice";

vi.mock("@/lib/blog", () => ({
  blogPosts: [
    {
      slug: DUPLICATED_SLUG,
      title: "First",
      description: "",
      publishedAt: "2026-01-01",
      readingTime: "1 min read",
      body: [],
    },
    {
      slug: DUPLICATED_SLUG,
      title: "Second — same slug, later date",
      description: "",
      publishedAt: "2026-02-02",
      readingTime: "1 min read",
      body: [],
    },
  ],
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

test("emits one entry when two posts resolve to the same URL", async () => {
  vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "closedloop.ai");
  const { default: sitemap } = await import("@/app/sitemap");
  const { locales } = await import("@/lib/site");

  const entries = sitemap();
  const blogEntries = entries.filter((entry) =>
    new URL(entry.url).pathname.endsWith(`/blog/${DUPLICATED_SLUG}`)
  );

  expect(blogEntries).toHaveLength(locales.length);
  expect(blogEntries[0].lastModified).toEqual(new Date("2026-02-02"));
});
