import type {
  AnchorHTMLAttributes,
  ComponentType,
  ReactNode,
  Ref,
} from "react";

export type NavigateOptions = {
  scroll?: boolean;
};

export type NavigationActions = {
  navigate: (href: string, options?: NavigateOptions) => void;
  replace: (href: string, options?: NavigateOptions) => void;
  back: () => void;
  forward: () => void;
  refresh: () => void;
};

export type RouteParams = Record<string, string | string[] | undefined>;

export type OrgPathBuilder = (orgRelativePath: string) => string;

export type ReadonlySearchParams = Omit<
  URLSearchParams,
  "append" | "delete" | "set" | "sort"
>;

export type NavigationLinkProps = Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "href"
> & {
  href: string;
  prefetch?: boolean;
  replace?: boolean;
  scroll?: boolean;
  children?: ReactNode;
  ref?: Ref<HTMLAnchorElement>;
};

export type NavigationAdapter = {
  useNavigationActions: () => NavigationActions;
  usePathValue: () => string;
  useRouteParamsValue: () => RouteParams;
  useSearchParamsSnapshot: () => ReadonlySearchParams;
  useNavigationEpoch?: () => number;
  isLocationCurrent?: () => boolean;
  useOrgPathBuilder: () => OrgPathBuilder;
  Link: ComponentType<NavigationLinkProps>;
};
