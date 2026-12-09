import { afterEach, expect, test, vi } from "vitest";
import Page, {
  generateMetadata,
} from "../app/(unauthenticated)/sign-up/[[...sign-up]]/page";
import { SignUpPageContent } from "../app/(unauthenticated)/sign-up/sign-up-page-content";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: () => Promise.resolve(new Headers({ host: "app.closedloop.ai" })),
}));
vi.mock("@repo/auth/server", () => ({
  auth: () => Promise.resolve({ getToken: () => Promise.resolve(null) }),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

test("Sign Up Page resolves server data before rendering shared content", async () => {
  const page = await Page();
  expect(page.type).toBe(SignUpPageContent);
  expect(page.props.browserRun).toBeNull();
});

test("generateMetadata gives a sessionless redirect_url visitor the generic metadata", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");

  const metadata = await generateMetadata({
    searchParams: Promise.resolve({
      redirect_url: "https://app.closedloop.ai/acme/features/FEA-3826",
    }),
  });

  expect(fetchSpy).not.toHaveBeenCalled();
  expect(metadata.title).toBe("Closedloop.ai");
});

test("generateMetadata falls back to sign-up metadata without redirect_url", async () => {
  const metadata = await generateMetadata({
    searchParams: Promise.resolve({}),
  });

  expect(metadata.title).toBe("Create an account | Closedloop.ai");
});

test("generateMetadata falls back for a repeated redirect_url param", async () => {
  const metadata = await generateMetadata({
    searchParams: Promise.resolve({ redirect_url: ["/a", "/b"] }),
  });

  expect(metadata.title).toBe("Create an account | Closedloop.ai");
});
