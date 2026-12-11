export const INSTALL_LABEL = "Install";

export const INSTALL_CANCEL_LABEL = "Cancel";

export const INSTALL_OVERWRITE_TITLE = "Replace the file on disk?";

export const INSTALL_OVERWRITE_DESCRIPTION =
  "This file differs from the revision you're installing and will be overwritten.";

export const INSTALL_SUCCESS_TOAST = "Installed";

export function installNewFileTitle(path: string): string {
  return `Install to ${path}?`;
}
