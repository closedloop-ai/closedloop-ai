import type {
  DesktopSignInFraming,
  DesktopSignInMethod,
} from "@repo/api/src/types/desktop-authorize-url";
import type {
  AuthAdapter,
  AuthSnapshot,
} from "@repo/app/shared/auth/auth-adapter";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { DESKTOP_AUTH_TOKEN_SENTINEL } from "../../shared/cloud-api-fetch-contract";
import { DesktopSignInAccountConfirmDialog } from "../components/desktop-sign-in-account-confirm-dialog";
import type {
  DesktopAuthState,
  DesktopBrowserSignInResult,
  DesktopSignInOptions,
} from "../types/desktop-api";
import { type BridgeStore, createBridgeStore } from "./bridge-store";

const LOADING_STATE: DesktopAuthState = {
  status: "loading",
  userId: null,
  organizationId: null,
};

const SIGNED_OUT_STATE: DesktopAuthState = {
  status: "signed_out",
  userId: null,
  organizationId: null,
};

function hasDesktopAuthBridge(): boolean {
  return typeof window.desktopApi?.getDesktopAuthState === "function";
}

type DesktopAuthStore = BridgeStore<DesktopAuthState>;

export function createDesktopAuthStore(): DesktopAuthStore {
  return createBridgeStore<DesktopAuthState>({
    hasBridge: hasDesktopAuthBridge,
    pull: () => window.desktopApi.getDesktopAuthState(),

    subscribe: (onChange) =>
      window.desktopApi.onDesktopAuthStateChanged?.(onChange),
    initial: LOADING_STATE,
    fallback: SIGNED_OUT_STATE,
  });
}

export type DesktopAuthContextValue = {
  state: DesktopAuthState;

  beginSignIn: (
    method?: DesktopSignInMethod,
    emailHint?: string,
    framing?: DesktopSignInFraming,
    options?: DesktopSignInOptions
  ) => Promise<DesktopBrowserSignInResult>;

  cancelSignIn: () => Promise<void>;

  signOut: () => Promise<void>;
};

const DesktopAuthContext = createContext<DesktopAuthContextValue | null>(null);

export function DesktopAuthProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  const storeRef = useRef<DesktopAuthStore | null>(null);
  if (storeRef.current === null) {
    storeRef.current = createDesktopAuthStore();
  }
  const store = storeRef.current;
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);

  const signInCallRef = useRef<{ declined: boolean } | null>(null);

  const { organizationId, userId } = state;
  const isLoaded = state.status !== "loading";
  // The main process replaces this sentinel with the real token on the IPC bridge.
  const token =
    state.status === "authenticated" ? DESKTOP_AUTH_TOKEN_SENTINEL : null;
  // Repeated IPC snapshots must keep the API client and its query scopes stable.
  const authAdapter = useMemo<AuthAdapter>(() => {
    const snapshot: AuthSnapshot = {
      isLoaded,
      userId,
      orgId: organizationId,
      getToken: () => Promise.resolve(token),
    };
    return { useAuthSnapshot: () => snapshot };
  }, [isLoaded, organizationId, token, userId]);

  const contextValue = useMemo<DesktopAuthContextValue>(
    () => ({
      state,
      beginSignIn: async (
        method?: DesktopSignInMethod,
        emailHint?: string,
        framing?: DesktopSignInFraming,
        options?: DesktopSignInOptions
      ): Promise<DesktopBrowserSignInResult> => {
        if (!hasDesktopAuthBridge()) {
          return { ok: false, reason: "unavailable" };
        }
        const call = { declined: false };
        signInCallRef.current = call;
        const result = await window.desktopApi.beginDesktopSignIn(
          method,
          emailHint,
          framing,
          options
        );
        return !result.ok && call.declined
          ? { ok: false, reason: "declined" }
          : result;
      },
      cancelSignIn: () =>
        hasDesktopAuthBridge()
          ? window.desktopApi.cancelDesktopSignIn()
          : Promise.resolve(),
      signOut: () =>
        hasDesktopAuthBridge()
          ? window.desktopApi.signOutDesktop()
          : Promise.resolve(),
    }),
    [state]
  );

  return (
    <DesktopAuthContext.Provider value={contextValue}>
      <AuthAdapterProvider adapter={authAdapter}>
        {children}
      </AuthAdapterProvider>
      {}
      {state.pendingAccount ? (
        <DesktopSignInAccountConfirmDialog
          account={state.pendingAccount}
          onCancel={() => {
            if (signInCallRef.current) {
              signInCallRef.current.declined = true;
            }
            contextValue.cancelSignIn().catch(() => undefined);
          }}
          onConfirm={() => {
            const endSignIn = () => {
              contextValue.cancelSignIn().catch(() => undefined);
            };
            if (window.desktopApi.confirmDesktopSignIn) {
              window.desktopApi.confirmDesktopSignIn().catch(endSignIn);
            } else {
              endSignIn();
            }
          }}
        />
      ) : null}
    </DesktopAuthContext.Provider>
  );
}

export function useDesktopAuth(): DesktopAuthContextValue {
  const value = useContext(DesktopAuthContext);
  if (!value) {
    throw new Error(
      "useDesktopAuth requires a <DesktopAuthProvider> ancestor (mounted in DesktopAppCoreProvider)."
    );
  }
  return value;
}

export function useDesktopAuthOptional(): DesktopAuthContextValue | null {
  return useContext(DesktopAuthContext);
}
