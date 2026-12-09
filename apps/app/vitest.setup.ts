import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

process.env.SKIP_ENV_VALIDATION = "true";

process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
process.env.NEXT_PUBLIC_WEB_URL = "http://localhost:3001";
process.env.NEXT_PUBLIC_DOCS_URL = "http://localhost:3001/docs";
process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_key";
process.env.NEXT_PUBLIC_CLERK_SIGN_IN_URL = "/sign-in";
process.env.NEXT_PUBLIC_CLERK_SIGN_UP_URL = "/sign-up";
process.env.NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL = "/";
process.env.NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL = "/";
process.env.API_URL = "http://localhost:3002";

const localStorageStore = new Map<string, string>();
const stableLocalStorage = createStableLocalStorage(localStorageStore);
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: stableLocalStorage,
});
if (globalThis.window !== undefined) {
  Object.defineProperty(globalThis.window, "localStorage", {
    configurable: true,
    value: stableLocalStorage,
  });
}

afterEach(cleanup);
afterEach(() => {
  localStorageStore.clear();
});

// Guarded for `@vitest-environment node` test files where Element is undefined.
if (typeof Element !== "undefined") {
  Element.prototype.scrollIntoView = () => {};
}

if (globalThis.window !== undefined && !globalThis.window.matchMedia) {
  Object.defineProperty(globalThis.window, "matchMedia", {
    configurable: true,
    value: (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
    writable: true,
  });
}

function createStableLocalStorage(
  store: Map<string, string>
): Pick<
  Storage,
  "clear" | "getItem" | "key" | "length" | "removeItem" | "setItem"
> {
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(String(key)) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(String(key));
    },
    setItem(key: string, value: string) {
      store.set(String(key), String(value));
    },
  };
}

vi.mock("@repo/navigation/use-navigation", async () => {
  const nav = await import("next/navigation");
  const { useMemo } = await import("react");
  return {
    useNavigation: () => {
      const router = nav.useRouter();
      return useMemo(
        () => ({
          navigate: (href: string, options?: { scroll?: boolean }) => {
            if (options === undefined) {
              router.push(href);
              return;
            }
            router.push(href, options);
          },
          replace: (href: string, options?: { scroll?: boolean }) => {
            if (options === undefined) {
              router.replace(href);
              return;
            }
            router.replace(href, options);
          },
          back: () => router.back(),
          forward: () => router.forward(),
          refresh: () => router.refresh(),
        }),
        [router]
      );
    },
  };
});

vi.mock("@repo/navigation/use-path", async () => {
  const nav = await import("next/navigation");
  return {
    usePath: () => nav.usePathname(),
  };
});

vi.mock("@repo/navigation/use-route-params", async () => {
  const nav = await import("next/navigation");
  return {
    useRouteParams: () => nav.useParams() ?? {},
  };
});

vi.mock("@repo/navigation/use-search-params-value", async () => {
  const nav = await import("next/navigation");
  return {
    useSearchParamsValue: () => nav.useSearchParams(),
  };
});

vi.mock("@repo/navigation/use-org-path", async () => {
  const nav = await import("next/navigation");
  return {
    useOrgPath: () => {
      const params = nav.useParams() ?? {};
      const slug = typeof params.orgSlug === "string" ? params.orgSlug : "";
      return (path: string) => (slug ? `/${slug}${path}` : path);
    },
  };
});

vi.mock("@repo/navigation/link", async () => {
  const { createElement } = await import("react");
  type ShimLinkProps = Record<string, unknown> & {
    href: string;
    prefetch?: boolean;
    replace?: boolean;
    scroll?: boolean;
  };
  return {
    Link: ({
      href,
      prefetch: _prefetch,
      replace: _replace,
      scroll: _scroll,
      children,
      ...rest
    }: ShimLinkProps & { children?: unknown }) =>
      createElement("a", { href, ...rest }, children as never),
  };
});
