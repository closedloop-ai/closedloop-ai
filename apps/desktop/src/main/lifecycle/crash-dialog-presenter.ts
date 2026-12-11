import { isWindowRevealSuppressed } from "./window-reveal-suppression.js";

export type CrashDialogPresenterDeps = {
  argv: readonly string[];
  isPackaged: boolean;
  showErrorBox: (title: string, body: string) => void;
  writeStderr: (text: string) => void;
};

export type CrashDialogPresenter = (title: string, body: string) => void;

export function createCrashDialogPresenter(
  deps: CrashDialogPresenterDeps
): CrashDialogPresenter {
  if (isWindowRevealSuppressed(deps.argv, { isPackaged: deps.isPackaged })) {
    return (title, body) => deps.writeStderr(`${title}\n${body}\n`);
  }
  return deps.showErrorBox;
}
