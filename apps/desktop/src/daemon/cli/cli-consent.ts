import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  DESKTOP_WELCOME_CTA_LABEL,
  WELCOME_PRIVACY_LABEL,
  WELCOME_PRIVACY_POLICY_LINK_LABEL,
  WELCOME_WHAT_WE_DO_LABEL,
  welcomePrivacyCopy,
  welcomeWhatWeDoCopy,
} from "@repo/app/onboarding/components/guided-onboarding-welcome-copy";
import {
  ANALYZED_SESSION_SOURCES,
  ANALYZED_SESSION_SOURCES_WITHOUT_GROK,
  formatAnalyzedSessionSources,
} from "@repo/app/onboarding/lib/analyzed-session-sources";
import { privacyPolicyHref } from "@repo/app/onboarding/lib/legal-links";
import {
  DATA_SYNC_LEVEL_COPY,
  dataLineEgressLabel,
  SYNC_CONSENT_DESCRIPTION,
  SYNC_CONSENT_HEADING,
  SYNC_LEVEL_GROUP_LABEL,
} from "@repo/app/shared/lib/data-sync-copy";
import { offeredDataSyncLevelsWithoutRedaction } from "@repo/app/shared/lib/data-sync-level-options";
import {
  CLI_COPY,
  cliConsentNotRecorded,
  cliStatusUnreadable,
  cliSyncLevelRecorded,
} from "../daemon-cli-copy.js";
import {
  DaemonControlCommand,
  type DaemonStatus,
} from "../daemon-control-protocol.js";
import { DaemonSignInState } from "../daemon-sign-in-status.js";
import type { ServiceControl } from "../service/service-control.js";
import type { CliPrompt } from "./cli-context.js";

const YES_ANSWER = /^y(es)?$/i;
const NO_ANSWER = /^(n(o)?)?$/i;

export const ConsentOutcome = {
  Recorded: "recorded",
  Declined: "declined",
  NoTerminal: "no_terminal",
  Failed: "failed",
} as const;
export type ConsentOutcome =
  (typeof ConsentOutcome)[keyof typeof ConsentOutcome];

export type ConsentDeps = {
  control: ServiceControl;
  prompt: CliPrompt | null;
  out: (line: string) => void;
  err: (line: string) => void;
};

export async function runConsentFlow(
  deps: ConsentDeps,
  options: { onlyIfMissing: boolean }
): Promise<ConsentOutcome> {
  await deps.control.ensureRunning();
  let status = await readStatus(deps.control);
  if (options.onlyIfMissing && isConsentComplete(status)) {
    return ConsentOutcome.Recorded;
  }
  const { prompt } = deps;
  if (prompt === null) {
    deps.err(CLI_COPY.consentNeedsTerminal);
    return ConsentOutcome.NoTerminal;
  }
  if (!status.consent.sessionAnalysisAgreed) {
    const agreed = await askWelcomeAgreement(status, prompt, deps.out);
    if (!agreed) {
      deps.err(CLI_COPY.nothingRecorded);
      return ConsentOutcome.Declined;
    }
    status = await record(deps, {});
  }
  if (!isSessionRestored(status)) {
    deps.out(CLI_COPY.syncLevelNotSignedIn);
    return ConsentOutcome.Recorded;
  }
  const level = await askSyncLevel(status, prompt, deps.out);
  if (level === null) {
    deps.err(CLI_COPY.syncLevelNotRecorded);
    return ConsentOutcome.Declined;
  }
  await record(deps, { level });
  deps.out(cliSyncLevelRecorded(level));
  return ConsentOutcome.Recorded;
}

function isConsentComplete(status: DaemonStatus): boolean {
  return (
    status.consent.sessionAnalysisAgreed &&
    (!isSessionRestored(status) || status.consent.syncConsentRecorded)
  );
}

async function readStatus(control: ServiceControl): Promise<DaemonStatus> {
  const reply = await control.request({ command: DaemonControlCommand.Status });
  if (reply?.ok) {
    return reply.status;
  }
  throw new Error(
    cliStatusUnreadable(reply?.error ?? CLI_COPY.daemonProblemNotRunning)
  );
}

async function record(
  deps: ConsentDeps,
  answer: { level?: DataSyncLevel }
): Promise<DaemonStatus> {
  const reply = await deps.control.request({
    command: DaemonControlCommand.RecordConsent,
    ...answer,
  });
  if (reply?.ok) {
    return reply.status;
  }
  throw new Error(
    cliConsentNotRecorded(reply?.error ?? CLI_COPY.consentDaemonNotRunning)
  );
}

async function askWelcomeAgreement(
  status: DaemonStatus,
  prompt: CliPrompt,
  out: (line: string) => void
): Promise<boolean> {
  const sources = formatAnalyzedSessionSources(
    status.consent.grokSessionCollection
      ? ANALYZED_SESSION_SOURCES
      : ANALYZED_SESSION_SOURCES_WITHOUT_GROK
  );
  out(`${WELCOME_WHAT_WE_DO_LABEL} ${welcomeWhatWeDoCopy(sources)}`);
  out("");
  out(`${WELCOME_PRIVACY_LABEL} ${welcomePrivacyCopy(sources)}`);
  out(`${WELCOME_PRIVACY_POLICY_LINK_LABEL}: ${privacyPolicyHref()}`);
  out("");
  for (;;) {
    const answer = await prompt(`${DESKTOP_WELCOME_CTA_LABEL} [y/N] `);
    if (answer === null) {
      return false;
    }
    if (YES_ANSWER.test(answer.trim())) {
      return true;
    }
    if (NO_ANSWER.test(answer.trim())) {
      return false;
    }
  }
}

async function askSyncLevel(
  status: DaemonStatus,
  prompt: CliPrompt,
  out: (line: string) => void
): Promise<DataSyncLevel | null> {
  const levels = offeredDataSyncLevelsWithoutRedaction(
    status.consent.syncConsentRecorded ? status.consent.dataSyncLevel : null
  );
  out(SYNC_CONSENT_HEADING);
  out(SYNC_CONSENT_DESCRIPTION);
  out("");
  for (const [index, level] of levels.entries()) {
    for (const line of renderLevel(index + 1, level)) {
      out(line);
    }
  }
  out("");
  for (;;) {
    const answer = await prompt(
      `${SYNC_LEVEL_GROUP_LABEL} [1-${levels.length}] `
    );
    if (answer === null || answer.trim() === "") {
      return null;
    }
    const level = levels[Number(answer.trim()) - 1];
    if (level !== undefined) {
      return level;
    }
  }
}

function renderLevel(position: number, level: DataSyncLevel): string[] {
  const copy = DATA_SYNC_LEVEL_COPY[level];
  return [
    `${position}. ${copy.title}: ${copy.description}`,
    ...copy.dataLines.map(
      (line) => `     ${line.label}: ${dataLineEgressLabel(line.kind)}`
    ),
    ...(copy.caveat === undefined ? [] : [`     ${copy.caveat}`]),
  ];
}

function isSessionRestored(status: DaemonStatus): boolean {
  return (
    status.signIn.restored ?? status.signIn.state === DaemonSignInState.SignedIn
  );
}
