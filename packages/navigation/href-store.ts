import type {
  NavigateOptions,
  NavigationActions,
  ReadonlySearchParams,
} from "./navigation-adapter";

export type HrefStoreOptions = {
  initialHref?: string;
  onHrefChange?: (href: string) => void;
  onRefresh?: () => void;
};

export type HrefStore = {
  actions: NavigationActions;
  subscribe: (listener: () => void) => () => void;
  getHref: () => string;
  getPath: () => string;
  getSearchSnapshot: () => ReadonlySearchParams;
  getEpoch: () => number;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  syncExternalHref: (href: string) => void;
  getHistory: () => readonly string[];
};

export function createHrefStore(options: HrefStoreOptions = {}): HrefStore {
  const { initialHref = "/", onHrefChange, onRefresh } = options;

  let stack: string[] = [initialHref];
  let index = 0;
  const visited: string[] = [initialHref];
  let searchSnapshot = parseSearch(initialHref);
  const listeners = new Set<() => void>();

  let epoch = 0;
  const emit = () => {
    epoch += 1;
    searchSnapshot = parseSearch(stack[index]);
    for (const listener of listeners) {
      listener();
    }
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const navigate = (href: string, _options?: NavigateOptions) => {
    stack = [...stack.slice(0, index + 1), href];
    index += 1;
    visited.push(href);
    emit();
    onHrefChange?.(href);
  };

  const replace = (href: string, _options?: NavigateOptions) => {
    stack[index] = href;
    visited.push(href);
    emit();
    onHrefChange?.(href);
  };

  const back = () => {
    if (index === 0) {
      return;
    }
    index -= 1;
    emit();
    onHrefChange?.(stack[index]);
  };

  const forward = () => {
    if (index >= stack.length - 1) {
      return;
    }
    index += 1;
    emit();
    onHrefChange?.(stack[index]);
  };

  const refresh = () => {
    onRefresh?.();
  };

  const actions: NavigationActions = {
    navigate,
    replace,
    back,
    forward,
    refresh,
  };

  const syncExternalHref = (href: string) => {
    if (href === stack[index]) {
      return;
    }
    stack = [...stack.slice(0, index + 1), href];
    index += 1;
    visited.push(href);
    emit();
  };

  return {
    actions,
    subscribe,
    getHref: () => stack[index],
    getPath: () => parsePath(stack[index]),
    getSearchSnapshot: () => searchSnapshot,
    getEpoch: () => epoch,
    canGoBack: () => index > 0,
    canGoForward: () => index < stack.length - 1,
    syncExternalHref,
    getHistory: () => [...visited],
  };
}

export function parsePath(href: string): string {
  const queryStart = href.indexOf("?");
  if (queryStart === -1) {
    return href;
  }
  return href.slice(0, queryStart);
}

function parseSearch(href: string): ReadonlySearchParams {
  const queryStart = href.indexOf("?");
  if (queryStart === -1) {
    return new URLSearchParams();
  }
  return new URLSearchParams(href.slice(queryStart + 1));
}
