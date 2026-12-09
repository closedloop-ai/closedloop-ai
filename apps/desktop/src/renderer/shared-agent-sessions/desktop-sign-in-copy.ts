import type {
  DesktopAuthStatus,
  DesktopBrowserSignInFailure,
} from "../types/desktop-api";

export function signInPendingMessage(status: DesktopAuthStatus): string {
  switch (status) {
    case "exchanging":
      return "Finishing sign-in...";
    case "awaiting_redirect":
      return "Waiting for you to finish in your browser...";
    default:
      return "Opening your browser...";
  }
}

export function signInFailureMessage(
  reason: DesktopBrowserSignInFailure
): string {
  switch (reason) {
    case "start_failed":
      return "Couldn't start sign-in. Please try again — restart the app if it keeps failing.";
    case "open_failed":
      return "Couldn't open your browser. Try again.";
    case "redirect_timeout":
      return "Sign-in timed out waiting for your browser. Try again.";
    case "state_mismatch":
      return "The sign-in response failed a security check. Try again.";
    case "expired":
      return "The sign-in request expired. Try again.";
    case "exchange_failed":
      return "Sign-in completed but credentials couldn't be established. Try again.";
    case "already_in_progress":
      return "A sign-in is already in progress.";
    default:
      return "Sign-in isn't available right now. Try again.";
  }
}

export const DESKTOP_SIGN_IN_ACCOUNT_CONFIRM_COPY = {
  title: "Connect with this account?",
  confirmLabel: "Confirm",
  cancelLabel: "Cancel",
} as const;
