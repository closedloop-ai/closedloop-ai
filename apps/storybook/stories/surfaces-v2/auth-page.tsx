import { useClerk, useSignIn } from "@repo/auth/client";
import type { Decorator } from "@storybook/react";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { AuthLayoutContent } from "@/app/(unauthenticated)/auth-layout-content";

export function AuthPage({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    for (const image of ref.current?.querySelectorAll("img") ?? []) {
      for (const attribute of ["src", "srcset"]) {
        const value = image.getAttribute(attribute);
        if (value) {
          image.setAttribute(
            attribute,
            value.replace(/(^|\s|,)\/(?!app-public\/)/g, "$1/app-public/")
          );
        }
      }
    }
  });
  return (
    <div className="contents" ref={ref}>
      <AuthLayoutContent>{children}</AuthLayoutContent>
    </div>
  );
}

type ClerkState = {
  loaded?: boolean;
  status?: string;
  signedOut?: boolean;
  sso?: () => Promise<unknown>;
  user?: Record<string, unknown>;
};

type Mutable = Record<string, unknown>;

function asMutable(value: object): Mutable {
  return value as Mutable;
}

function ClerkStateScope({
  state,
  children,
}: {
  state: ClerkState;
  children: ReactNode;
}) {
  const clerk = asMutable(useClerk());
  const signIn = asMutable(useSignIn().signIn ?? {});
  const [restore] = useState(() => {
    const undo: Array<() => void> = [];
    const set = (target: Mutable, key: string, value: unknown) => {
      const had = Object.hasOwn(target, key);
      const previous = target[key];
      target[key] = value;
      undo.push(() => {
        if (had) {
          target[key] = previous;
        } else {
          delete target[key];
        }
      });
    };
    if (state.loaded !== undefined) {
      set(clerk, "loaded", state.loaded);
    }
    if (state.status !== undefined) {
      set(clerk, "status", state.status);
    }
    if (state.sso) {
      set(signIn, "sso", state.sso);
    }
    if (state.signedOut) {
      set(clerk, "user", null);
    } else if (state.user) {
      set(clerk, "user", { ...(clerk.user as Mutable), ...state.user });
    }
    return () => {
      for (const step of undo.reverse()) {
        step();
      }
    };
  });
  useEffect(() => restore, [restore]);
  return <>{children}</>;
}

export function withClerkState(state: ClerkState): Decorator {
  return (Story) => (
    <ClerkStateScope state={state}>
      <Story />
    </ClerkStateScope>
  );
}

function FastForwardScope({
  delays,
  children,
}: {
  delays: readonly number[];
  children: ReactNode;
}) {
  const [restore] = useState(() => {
    const original = globalThis.setTimeout;
    const patched = ((
      handler: TimerHandler,
      timeout?: number,
      ...rest: unknown[]
    ) =>
      original(
        handler,
        timeout !== undefined && delays.includes(timeout) ? 0 : timeout,
        ...rest
      )) as typeof setTimeout;
    globalThis.setTimeout = patched;
    return () => {
      if (globalThis.setTimeout === patched) {
        globalThis.setTimeout = original;
      }
    };
  });
  useEffect(() => restore, [restore]);
  return <>{children}</>;
}

export function withFastForward(delays: readonly number[]): Decorator {
  return (Story) => (
    <FastForwardScope delays={delays}>
      <Story />
    </FastForwardScope>
  );
}

export function pending(): Promise<never> {
  return new Promise<never>(() => {});
}
