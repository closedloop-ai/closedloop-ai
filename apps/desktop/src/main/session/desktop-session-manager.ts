import { AuthOutcome, AuthReason } from "@closedloop-ai/telemetry-contract/app";
import {
  type DesktopSignInFraming,
  DesktopSignInMethod,
} from "@repo/api/src/types/desktop-authorize-url";
import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity";
import {
  OnboardingAccountOutcome,
  onboardingFailedAccountModesForOutcome,
} from "@repo/api/src/types/onboarding-analytics.ts";
import {
  type DesktopAuthState,
  DesktopAuthStatus,
  type DesktopBootstrapOrganizationInput,
  type DesktopBootstrapOrganizationResult,
  type DesktopBrowserSignInFailure,
  type DesktopBrowserSignInResult,
  type DesktopExistingUserResolution,
} from "../../shared/contracts.js";
import { desktopAuthAccountOutcome } from "../../shared/desktop-auth-account-outcome.js";
import type { DesktopPopSigner } from "../auth/desktop-pop.js";
import {
  authReasonForSessionRequestError,
  type DesktopAuthFailureEventInput,
  signInExchangeFailedOutcome,
  signInRedirectFailedOutcome,
  signInRedirectFailureReason,
} from "../cloud/auth-failure-telemetry.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type { DesktopAccountAdmission } from "./desktop-account-admission.js";
import { DesktopBootstrapSession } from "./desktop-bootstrap-session.js";
import {
  awaitLoopbackCallback,
  prepareBrowserSignIn,
  resolveBrowserSignInDeps,
} from "./desktop-browser-sign-in-loopback.js";
import {
  type DesktopSessionResult,
  type DesktopSessionTokens,
  refreshDesktopSession,
  revokeDesktopSession,
} from "./desktop-session-client.js";
import type {
  DesktopExistingUserDeps,
  DesktopSessionClientFns,
  DesktopSessionManagerDeps,
  ResolvedBrowserSignInDeps,
} from "./desktop-session-manager-types.js";
import type {
  DesktopSessionRecord,
  DesktopSessionStore,
} from "./desktop-session-store.js";
import {
  type DesktopSignInAnalytics,
  onboardingFailureReason,
} from "./desktop-sign-in-analytics.js";
import {
  type DesktopSignInConfirmation,
  isRedeemedAccount,
  waitForSignInConfirmation,
} from "./desktop-sign-in-confirmation.js";

const DEFAULT_REFRESH_SKEW_MS = 60_000;

type SignInRun = {
  cancelled: boolean;
  abort: AbortController;
  browserOpened: boolean;
  accountCreated: boolean;
  framing?: DesktopSignInFraming;
  failureReported: boolean;
  analytics: DesktopSignInAnalytics | null;
  confirm?: () => void;
  settled?: Promise<DesktopBrowserSignInResult>;
};

export class DesktopSessionManager {
  private readonly store: DesktopSessionStore;
  private readonly popSigner: DesktopPopSigner;
  private readonly resolveApiOrigin: () => string;
  private readonly resolveGatewayId: () => string;
  private readonly fetchImpl?: typeof fetch;
  private readonly now: () => number;
  private readonly refreshSkewMs: number;
  private readonly client: DesktopSessionClientFns;
  private readonly browserSignIn?: ResolvedBrowserSignInDeps;
  private readonly existingUser?: DesktopExistingUserDeps;
  private readonly beginSignInAnalytics?: () => DesktopSignInAnalytics | null;
  private readonly reportAuthFailure?: (
    input: DesktopAuthFailureEventInput
  ) => void;
  private readonly logDiagnostic?: (message: string) => void;
  private signInRun: SignInRun | null = null;
  private existingUserResolution: DesktopExistingUserResolution = {
    kind: "none",
    dismissed: false,
  };
  private readonly resolutionListeners = new Set<
    (resolution: DesktopExistingUserResolution) => void
  >();

  private state: DesktopAuthState = {
    status: DesktopAuthStatus.Loading,
    userId: null,
    organizationId: null,
    accountOutcome: OnboardingAccountOutcome.Unknown,
    authGeneration: 0,
  };
  private session: DesktopSessionRecord | null = null;
  private accessToken: string | null = null;
  private accessTokenExpiresAtMs: number | null = null;
  private accessTokenOrigin: string | null = null;
  private readonly bootstrapSession: DesktopBootstrapSession;
  private refreshInFlight: Promise<
    DesktopSessionResult<DesktopSessionTokens>
  > | null = null;
  private sessionGeneration = 0;
  private signInAccountCreated = false;
  private readonly listeners = new Set<(state: DesktopAuthState) => void>();

  constructor(deps: DesktopSessionManagerDeps) {
    this.beginSignInAnalytics = deps.beginSignInAnalytics;
    this.store = deps.store;
    this.popSigner = deps.popSigner;
    this.resolveApiOrigin = deps.resolveApiOrigin;
    this.resolveGatewayId = deps.resolveGatewayId;
    this.fetchImpl = deps.fetchImpl;
    this.now = deps.now ?? (() => Date.now());
    this.refreshSkewMs = deps.refreshSkewMs ?? DEFAULT_REFRESH_SKEW_MS;
    this.client = deps.client ?? {
      refresh: refreshDesktopSession,
      revoke: revokeDesktopSession,
    };
    this.bootstrapSession = new DesktopBootstrapSession({
      resolveApiOrigin: this.resolveApiOrigin,
      getGeneration: () => this.sessionGeneration,
      popSigner: this.popSigner,
      fetchImpl: this.fetchImpl,
      onAwaitingOrganization: (pendingUserId) =>
        this.setState(
          DesktopAuthStatus.Exchanging,
          null,
          undefined,
          pendingUserId
        ),
      applyTokens: (tokens, issuingOrigin) =>
        this.applyTokens(tokens, issuingOrigin),
    });
    this.browserSignIn = resolveBrowserSignInDeps(deps);
    this.existingUser = deps.existingUser;
    this.reportAuthFailure = deps.reportAuthFailure;
    this.logDiagnostic = deps.logDiagnostic;
  }

  getState(): DesktopAuthState {
    return this.state;
  }

  isAuthenticated(): boolean {
    return this.getState().status === DesktopAuthStatus.Authenticated;
  }

  isSignedOut(): boolean {
    return this.getState().status === DesktopAuthStatus.SignedOut;
  }

  getIdentity(): SignedInUserIdentity | null {
    return this.session
      ? {
          userId: this.session.userId,
          organizationId: this.session.organizationId,
        }
      : null;
  }

  getAccountAdmission(): DesktopAccountAdmission | null {
    const identity = this.getIdentity();
    if (!(identity && this.isAuthenticated())) {
      return null;
    }
    return { ...identity, generation: this.sessionGeneration };
  }

  subscribe(listener: (state: DesktopAuthState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getExistingUserResolution(): DesktopExistingUserResolution {
    return this.existingUserResolution;
  }

  subscribeExistingUserResolution(
    listener: (resolution: DesktopExistingUserResolution) => void
  ): () => void {
    this.resolutionListeners.add(listener);
    return () => {
      this.resolutionListeners.delete(listener);
    };
  }

  refreshExistingUserResolution(): void {
    this.recomputeExistingUserResolution();
  }

  dismissExistingUserPrompt(): void {
    if (!this.existingUser) {
      return;
    }
    this.existingUser.persistDismissal();
    this.recomputeExistingUserResolution();
  }

  private recomputeExistingUserResolution(): void {
    const deps = this.existingUser;
    if (!deps) {
      return;
    }
    const next = this.computeExistingUserResolution(deps);
    if (
      next.kind !== this.existingUserResolution.kind ||
      next.dismissed !== this.existingUserResolution.dismissed
    ) {
      this.existingUserResolution = next;
      for (const listener of this.resolutionListeners) {
        listener(next);
      }
    }
  }

  private computeExistingUserResolution(
    deps: DesktopExistingUserDeps
  ): DesktopExistingUserResolution {
    const dismissed = deps.hasDismissedPrompt();
    const signedOut =
      this.state.status === DesktopAuthStatus.SignedOut ||
      this.state.status === DesktopAuthStatus.RefreshFailed;
    if (!(signedOut && deps.hasApiKey()) || dismissed) {
      return { kind: "none", dismissed };
    }
    return { kind: "prompt", dismissed };
  }

  async restore(): Promise<void> {
    try {
      await this.restoreStoredSession();
    } catch (error) {
      this.settleUnrestorableSession(error);
    }
  }

  private settleUnrestorableSession(error: unknown): void {
    this.logDiagnostic?.(
      `Session restore could not settle: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    if (this.state.status !== DesktopAuthStatus.Loading) {
      return;
    }
    this.reportAuthFailure?.({
      outcome: AuthOutcome.TokenRefreshFailed,
      reason: AuthReason.Unknown,
    });
    this.clearSession(DesktopAuthStatus.RefreshFailed, { keepStored: true });
  }

  private async restoreStoredSession(): Promise<void> {
    const stored = this.store.getSession();
    if (!stored) {
      if (this.store.hasSession()) {
        this.reportAuthFailure?.({
          outcome: AuthOutcome.TokenRefreshFailed,
          reason: AuthReason.CredentialUnreadable,
        });
      }
      this.session = null;
      this.setState(DesktopAuthStatus.SignedOut, null);
      return;
    }

    this.session = stored;
    const result = await this.refreshNow();
    if (result.ok) {
      return;
    }
    if (result.retryable) {
      this.setState(DesktopAuthStatus.Authenticated, stored);
    }
  }

  async getAccessToken(): Promise<string | null> {
    if (!this.session) {
      return null;
    }
    if (
      this.accessToken &&
      this.accessTokenExpiresAtMs !== null &&
      this.now() < this.accessTokenExpiresAtMs - this.refreshSkewMs
    ) {
      return this.accessToken;
    }
    const result = await this.refreshNow();
    return result.ok ? this.accessToken : null;
  }

  async getAccessTokenIssuedBy(origin: string): Promise<string | null> {
    const token = await this.getAccessToken();
    return token !== null &&
      token === this.accessToken &&
      this.accessTokenOrigin === origin
      ? token
      : null;
  }

  invalidateAccessToken(rejectedToken?: string): void {
    if (rejectedToken !== undefined && this.accessToken !== rejectedToken) {
      return;
    }
    this.accessToken = null;
    this.accessTokenExpiresAtMs = null;
  }

  signOut(): Promise<void> {
    this.cancelSignIn();
    const session = this.session;
    this.bootstrapSession.clear();
    this.clearSession(DesktopAuthStatus.SignedOut);
    if (!session) {
      return Promise.resolve();
    }
    try {
      this.client
        .revoke({
          ...this.baseClientArgs(),
          refreshToken: session.refreshToken,
        })
        .catch(() => undefined);
    } catch {}
    return Promise.resolve();
  }

  async beginBrowserSignIn(
    method?: DesktopSignInMethod,
    emailHint?: string,
    framing?: DesktopSignInFraming,
    confirmation?: DesktopSignInConfirmation
  ): Promise<DesktopBrowserSignInResult> {
    const deps = this.browserSignIn;
    if (!deps) {
      return { ok: false, reason: "unavailable" };
    }
    if (this.signInRun || this.session !== null) {
      return { ok: false, reason: "already_in_progress" };
    }
    let analytics: DesktopSignInAnalytics | null = null;
    try {
      analytics = this.beginSignInAnalytics?.() ?? null;
    } catch {}
    const run: SignInRun = {
      cancelled: false,
      abort: new AbortController(),
      browserOpened: false,
      accountCreated: false,
      framing,
      failureReported: false,
      analytics,
    };
    this.signInRun = run;
    this.signInAccountCreated = false;
    run.settled = this.runBrowserSignIn(deps, run, {
      method,
      emailHint,
      framing,
      confirmation,
    });
    try {
      return await run.settled;
    } finally {
      if (this.signInRun === run) {
        this.signInRun = null;
      }
    }
  }

  cancelSignIn(): void {
    const run = this.signInRun;
    if (!run) {
      return;
    }
    this.reportSignInFailure(run, "cancelled");
    run.cancelled = true;
    run.abort.abort();
    this.signInRun = null;
    this.sessionGeneration += 1;
    if (this.session === null) {
      this.setState(DesktopAuthStatus.SignedOut, null);
    }
  }

  releaseSignIn(): Promise<void> {
    const settled = this.signInRun?.settled;
    this.cancelSignIn();
    return settled
      ? settled.then(
          () => undefined,
          () => undefined
        )
      : Promise.resolve();
  }

  private async runBrowserSignIn(
    deps: ResolvedBrowserSignInDeps,
    run: SignInRun,
    {
      method,
      emailHint,
      framing,
      confirmation,
    }: {
      method?: DesktopSignInMethod;
      emailHint?: string;
      framing?: DesktopSignInFraming;
      confirmation?: DesktopSignInConfirmation;
    }
  ): Promise<DesktopBrowserSignInResult> {
    this.setState(DesktopAuthStatus.OpeningBrowser, null);

    const setup = await prepareBrowserSignIn(deps, method, emailHint, framing);
    if (!setup) {
      return this.settleSignIn(run, { ok: false, reason: "start_failed" });
    }
    const { listener, authorizeUrl, pkce, state, descriptor } = setup;

    try {
      if (this.signInSuperseded(run)) {
        return { ok: false, reason: "cancelled" };
      }
      try {
        run.analytics?.register(pkce.codeChallenge);
      } catch {}
      run.browserOpened = true;
      try {
        await deps.openExternal(authorizeUrl);
      } catch {
        run.browserOpened = false;
        return this.settleSignIn(run, { ok: false, reason: "open_failed" });
      }
      if (this.signInSuperseded(run)) {
        return { ok: false, reason: "cancelled" };
      }

      this.setState(DesktopAuthStatus.AwaitingRedirect, null);
      const callback = await awaitLoopbackCallback(
        deps,
        run.abort.signal,
        listener,
        method === DesktopSignInMethod.Email
          ? deps.emailCallbackTimeoutMs
          : deps.callbackTimeoutMs
      );
      if (callback.kind === "cancelled") {
        return this.settleSignIn(run, { ok: false, reason: "cancelled" });
      }
      if (callback.kind === "timeout") {
        return this.settleSignIn(run, {
          ok: false,
          reason: "redirect_timeout",
        });
      }
      if (callback.state !== state) {
        return this.settleSignIn(run, { ok: false, reason: "state_mismatch" });
      }
      if (callback.error) {
        return this.settleSignIn(run, { ok: false, reason: "cancelled" });
      }
      if (!callback.code) {
        return this.settleSignIn(run, { ok: false, reason: "state_mismatch" });
      }
      if (this.signInSuperseded(run)) {
        return { ok: false, reason: "cancelled" };
      }
      run.accountCreated = callback.accountCreated;
      this.signInAccountCreated = callback.accountCreated;

      this.setState(DesktopAuthStatus.Exchanging, null);
      if (callback.desktopBootstrap) {
        const result = await this.bootstrapSession.redeem(deps, {
          code: callback.code,
          codeVerifier: pkce.codeVerifier,
          gatewayId: descriptor.gatewayId,
          redirectUri: listener.redirectUri,
        });
        return result.ok ? result : this.settleSignIn(run, result);
      }
      return await this.redeemAndComplete(deps, run, {
        code: callback.code,
        codeVerifier: pkce.codeVerifier,
        gatewayId: descriptor.gatewayId,
        redirectUri: listener.redirectUri,
        confirmation,
      });
    } finally {
      await listener.close().catch(() => undefined);
    }
  }

  async createBootstrapOrganization(
    organization: DesktopBootstrapOrganizationInput
  ): Promise<DesktopBootstrapOrganizationResult> {
    return await this.bootstrapSession.createOrganization(organization);
  }

  private async redeemAndComplete(
    deps: ResolvedBrowserSignInDeps,
    run: SignInRun,
    input: {
      code: string;
      codeVerifier: string;
      gatewayId: string;
      redirectUri: string;
      confirmation?: DesktopSignInConfirmation;
    }
  ): Promise<DesktopBrowserSignInResult> {
    const generation = this.sessionGeneration;
    let apiOrigin: string;
    let result: DesktopSessionResult<DesktopSessionTokens>;
    try {
      apiOrigin = this.resolveApiOrigin();
      result = await deps.redeem({
        apiOrigin,
        code: input.code,
        codeVerifier: input.codeVerifier,
        gatewayId: input.gatewayId,
        redirectUri: input.redirectUri,
        popSigner: this.popSigner,
        fetchImpl: this.fetchImpl,
      });
    } catch (error) {
      deps.logDiagnostic(
        `Browser sign-in exchange threw: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return this.settleSignIn(run, { ok: false, reason: "exchange_failed" });
    }
    if (result.ok && input.confirmation) {
      return await this.adoptOnceConfirmed(deps, run, {
        generation,
        tokens: result.value,
        issuingOrigin: apiOrigin,
        confirmation: input.confirmation,
      });
    }
    if (result.ok && this.sessionGeneration === generation) {
      this.applyTokens(result.value, apiOrigin);
    }
    if (result.ok && this.session !== null) {
      return { ok: true };
    }
    if (result.ok) {
      return this.settleSignIn(run, { ok: false, reason: "cancelled" });
    }
    const reason: DesktopBrowserSignInFailure =
      result.error === "invalid" ? "expired" : "exchange_failed";
    deps.logDiagnostic(
      `Browser sign-in exchange failed: ${result.error} ` +
        `(retryable=${result.retryable}, reason=${reason})`
    );
    if (!this.signInSuperseded(run)) {
      this.reportAuthFailure?.({
        outcome: signInExchangeFailedOutcome(run.accountCreated),
        reason: authReasonForSessionRequestError(result.error),
      });
    }
    return this.settleSignIn(run, { ok: false, reason });
  }

  private async adoptOnceConfirmed(
    deps: ResolvedBrowserSignInDeps,
    run: SignInRun,
    {
      generation,
      tokens,
      issuingOrigin,
      confirmation,
    }: {
      generation: number;
      tokens: DesktopSessionTokens;
      issuingOrigin: string;
      confirmation: DesktopSignInConfirmation;
    }
  ): Promise<DesktopBrowserSignInResult> {
    const live = () =>
      !this.signInSuperseded(run) && this.sessionGeneration === generation;
    const readAccount = () =>
      deps.fetchAccount(tokens.accessToken).catch(() => null);
    const account =
      (await readAccount()) ?? (live() ? await readAccount() : null);
    if (!live()) {
      await this.revokeUnadopted(tokens);
      return this.settleSignIn(run, { ok: false, reason: "cancelled" });
    }
    if (!isRedeemedAccount(account, tokens)) {
      deps.logDiagnostic(
        "Browser sign-in could not read the account it redeemed; not adopting it"
      );
      this.reportAuthFailure?.({
        outcome: signInExchangeFailedOutcome(run.accountCreated),
        reason: AuthReason.IdentityReadFailed,
      });
      await this.revokeUnadopted(tokens);
      return this.settleSignIn(run, { ok: false, reason: "exchange_failed" });
    }
    const { decision, confirm } = waitForSignInConfirmation(run.abort.signal);
    run.confirm = confirm;
    this.setState(DesktopAuthStatus.Exchanging, null, account);
    confirmation.onAwaitingConfirmation?.();
    const confirmed = await decision;
    run.confirm = undefined;
    if (confirmed && live()) {
      this.applyTokens(tokens, issuingOrigin);
      return { ok: true };
    }
    await this.revokeUnadopted(tokens);
    return this.settleSignIn(run, { ok: false, reason: "cancelled" });
  }

  confirmPendingSignIn(): void {
    this.signInRun?.confirm?.();
  }

  private async revokeUnadopted(tokens: DesktopSessionTokens): Promise<void> {
    try {
      await this.client.revoke({
        ...this.baseClientArgs(),
        refreshToken: tokens.refreshToken,
      });
    } catch {}
  }

  private signInSuperseded(run: SignInRun): boolean {
    return this.signInRun !== run;
  }

  private settleSignIn(
    run: SignInRun,
    result: DesktopBrowserSignInResult
  ): DesktopBrowserSignInResult {
    if (this.signInSuperseded(run)) {
      return { ok: false, reason: "cancelled" };
    }
    if (!result.ok) {
      const redirectReason = signInRedirectFailureReason(result.reason);
      if (redirectReason) {
        this.reportAuthFailure?.({
          outcome: signInRedirectFailedOutcome(run.framing),
          reason: redirectReason,
        });
      }
      this.reportSignInFailure(run, result.reason);
    }
    return this.finishSignIn(result);
  }

  private reportSignInFailure(
    run: SignInRun,
    reason: DesktopBrowserSignInFailure
  ): void {
    if (run.failureReported || this.session !== null) {
      return;
    }
    run.failureReported = true;
    const modes = onboardingFailedAccountModesForOutcome(
      desktopAuthAccountOutcome(
        DesktopAuthStatus.SignedOut,
        run.accountCreated
      ),
      run.browserOpened
    );
    if (!modes) {
      return;
    }
    try {
      run.analytics?.failed(modes, onboardingFailureReason(reason));
    } catch {}
  }

  private finishSignIn(
    result: DesktopBrowserSignInResult
  ): DesktopBrowserSignInResult {
    if (this.session === null) {
      this.setState(DesktopAuthStatus.SignedOut, null);
    } else {
      this.setState(DesktopAuthStatus.Authenticated, this.getIdentity());
    }
    return result;
  }

  private refreshNow(): Promise<DesktopSessionResult<DesktopSessionTokens>> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    const session = this.session;
    if (!session) {
      return Promise.resolve({ ok: false, error: "invalid", retryable: false });
    }
    const promise = this.performRefresh(session).finally(() => {
      this.refreshInFlight = null;
    });
    this.refreshInFlight = promise;
    return promise;
  }

  private async performRefresh(
    session: DesktopSessionRecord
  ): Promise<DesktopSessionResult<DesktopSessionTokens>> {
    const generation = this.sessionGeneration;
    const clientArgs = this.baseClientArgs();
    const result = await this.client.refresh({
      ...clientArgs,
      refreshToken: session.refreshToken,
    });
    if (this.sessionGeneration !== generation) {
      return result;
    }
    if (result.ok) {
      this.applyTokens(result.value, clientArgs.apiOrigin);
      return result;
    }
    this.reportAuthFailure?.({
      outcome: AuthOutcome.TokenRefreshFailed,
      reason: authReasonForSessionRequestError(result.error),
    });
    if (!result.retryable) {
      this.clearSession(DesktopAuthStatus.RefreshFailed);
    }
    return result;
  }

  private applyTokens(
    tokens: DesktopSessionTokens,
    issuingOrigin: string
  ): void {
    const record: DesktopSessionRecord = {
      refreshToken: tokens.refreshToken,
      refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
      userId: tokens.userId,
      organizationId: tokens.organizationId,
      gatewayId: this.resolveGatewayId(),
    };
    this.session = record;
    this.accessToken = tokens.accessToken;
    this.accessTokenOrigin = issuingOrigin;
    const expiresAtMs = Date.parse(tokens.accessTokenExpiresAt);
    this.accessTokenExpiresAtMs = Number.isNaN(expiresAtMs)
      ? null
      : expiresAtMs;
    try {
      this.store.setSession(record);
    } catch {}
    this.setState(DesktopAuthStatus.Authenticated, record);
  }

  private clearSession(
    status: DesktopAuthStatus,
    options?: { keepStored?: boolean }
  ): void {
    this.session = null;
    this.accessToken = null;
    this.accessTokenExpiresAtMs = null;
    this.bootstrapSession.clear();
    this.sessionGeneration += 1;
    this.signInAccountCreated = false;
    if (!options?.keepStored) {
      try {
        this.store.clear();
      } catch {}
    }
    this.setState(status, null);
  }

  private baseClientArgs(): {
    apiOrigin: string;
    popSigner: DesktopPopSigner;
    fetchImpl?: typeof fetch;
  } {
    return {
      apiOrigin: this.resolveApiOrigin(),
      popSigner: this.popSigner,
      fetchImpl: this.fetchImpl,
    };
  }

  private setState(
    status: DesktopAuthStatus,
    identity: { userId: string; organizationId: string } | null,
    pendingAccount?: DesktopIdentity,
    pendingUserId?: string
  ): void {
    let authGeneration = this.state.authGeneration ?? 0;
    if (
      (status === DesktopAuthStatus.Authenticated) !==
      this.isAuthenticated()
    ) {
      authGeneration += 1;
    }
    this.state = {
      status,
      authGeneration,
      userId: identity?.userId ?? null,
      organizationId: identity?.organizationId ?? null,
      accountOutcome: desktopAuthAccountOutcome(
        status,
        this.signInAccountCreated
      ),
      ...(pendingUserId ? { awaitingOrganization: true, pendingUserId } : {}),
      ...(pendingAccount ? { pendingAccount } : {}),
    };
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch (error) {
        this.logDiagnostic?.(
          `Auth state subscriber threw: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
    this.recomputeExistingUserResolution();
  }
}
