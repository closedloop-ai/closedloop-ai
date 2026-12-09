import { DESKTOP_AUTHORIZE_PATHNAME } from "./desktop-authorize-url.ts";

export const desktopAuthorizePathCases = [
  {
    name: "bare authorize page",
    pathname: DESKTOP_AUTHORIZE_PATHNAME,
    expected: true,
  },
  {
    name: "org-scoped authorize page",
    pathname: `/acme${DESKTOP_AUTHORIZE_PATHNAME}`,
    expected: true,
  },
  {
    name: "bare connect page",
    pathname: "/settings/integrations/desktop/connect",
    expected: false,
  },
  {
    name: "org-scoped connect page",
    pathname: "/acme/settings/integrations/desktop/connect",
    expected: false,
  },
  {
    name: "final-segment near-miss",
    pathname: "/acme/settings/authorize",
    expected: false,
  },
  {
    name: "deeper prefix",
    pathname: `/acme/nested${DESKTOP_AUTHORIZE_PATHNAME}`,
    expected: false,
  },
  {
    name: "empty org segment",
    pathname: `/${DESKTOP_AUTHORIZE_PATHNAME}`,
    expected: false,
  },
  {
    name: "extra suffix",
    pathname: `${DESKTOP_AUTHORIZE_PATHNAME}/extra`,
    expected: false,
  },
  {
    name: "ordinary authenticated route",
    pathname: "/acme/dashboard",
    expected: false,
  },
  { name: "root", pathname: "/", expected: false },
] as const;
