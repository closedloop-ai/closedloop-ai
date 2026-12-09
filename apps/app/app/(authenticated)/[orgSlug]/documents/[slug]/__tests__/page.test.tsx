import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { resolveOgMetadata } = vi.hoisted(() => ({
  resolveOgMetadata: vi.fn(() => Promise.resolve({ title: "meta" })),
}));
vi.mock("@/lib/og-metadata", () => ({ resolveOgMetadata }));

vi.mock("../document-editor-container", () => ({
  DocumentEditorContainer: ({ slug }: { slug: string }) => (
    <div data-slug={slug} data-testid="doc-editor" />
  ),
}));

import DocumentPage, { generateMetadata } from "../page";

function makeParams(slug: string) {
  return { params: Promise.resolve({ orgSlug: "acme", slug }) };
}

describe("DocumentPage (/documents/[slug])", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("mounts the container for the slug", async () => {
    render(await DocumentPage(makeParams("onboarding")));

    expect(screen.getByTestId("doc-editor")).toHaveAttribute(
      "data-slug",
      "onboarding"
    );
  });

  it("serves OG metadata for the document from /documents/<slug>", async () => {
    const metadata = await generateMetadata(makeParams("ISS-42"));

    expect(resolveOgMetadata).toHaveBeenCalledWith("acme/documents/ISS-42");
    expect(metadata).toEqual({ title: "meta" });
  });
});
