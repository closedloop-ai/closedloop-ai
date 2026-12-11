import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import BlogPostPage, {
  generateMetadata,
} from "@/app/[locale]/(site)/blog/[slug]/page";
import { blogPosts } from "@/lib/blog";
import { NOT_FOUND_DIGEST } from "./support/next-navigation";

const KNOWN_SLUG = blogPosts[0].slug;
const MISSING_SLUG = "no-such-post";

const HTML_TEXT_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#x27;",
};
const HTML_TEXT_ESCAPABLE = /["&'<>]/g;

describe("generateMetadata", () => {
  test("titles the page after the post it found", async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ locale: "en", slug: KNOWN_SLUG }),
    });

    expect(metadata.title).toContain(blogPosts[0].title);
    expect(metadata.description).toBe(blogPosts[0].description);
  });

  test("falls back to generic blog metadata for an unknown slug", async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ locale: "en", slug: MISSING_SLUG }),
    });

    expect(metadata.title).toContain("Blog");
    expect(metadata.description).toBe("Closedloop.ai blog");
  });

  test("claims no og:url either way", async () => {
    const found = await generateMetadata({
      params: Promise.resolve({ locale: "en", slug: KNOWN_SLUG }),
    });
    const missing = await generateMetadata({
      params: Promise.resolve({ locale: "en", slug: MISSING_SLUG }),
    });

    expect(found.openGraph?.url).toBeUndefined();
    expect(missing.openGraph?.url).toBeUndefined();
  });
});

describe("BlogPostPage", () => {
  test("renders the post body when the slug resolves", async () => {
    const html = renderToStaticMarkup(
      await BlogPostPage({
        params: Promise.resolve({ locale: "en", slug: KNOWN_SLUG }),
      })
    );

    expect(html).toContain(asMarkupText(blogPosts[0].title));
    expect(html).toContain(asMarkupText(blogPosts[0].publishedAt));
    for (const paragraph of blogPosts[0].body) {
      expect(html).toContain(asMarkupText(paragraph));
    }
  });

  test("404s rather than rendering an empty article for an unknown slug", async () => {
    await expect(
      BlogPostPage({
        params: Promise.resolve({ locale: "en", slug: MISSING_SLUG }),
      })
    ).rejects.toMatchObject({ digest: NOT_FOUND_DIGEST });
  });
});

function asMarkupText(copy: string): string {
  return copy.replace(HTML_TEXT_ESCAPABLE, (char) => HTML_TEXT_ESCAPES[char]);
}
