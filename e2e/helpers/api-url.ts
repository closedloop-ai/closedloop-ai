import { localTrustedApiBaseUrl } from "../playwright-projects";
import { isClerkFreeRun } from "./clerk-free";

const LOCAL_APP_ORIGIN = "http://localhost:3000";
const LOCAL_API_ORIGIN = "http://localhost:3002";
const APP_PREVIEW_ALIAS_REGEX = /^app-(stage|prod)-git-/;
const APP_STAGE_ORIGIN = "https://app.stage.example";
const API_STAGE_ORIGIN = "https://api.stage.example";
const APP_PROD_ORIGIN = "https://app.closedloop.ai";
const API_PROD_ORIGIN = "https://api.closedloop.ai";
const APP_PREFIX_REGEX = /^app-/;
const TRAILING_SLASHES_REGEX = /\/+$/;

function stripTrailingSlashes(url: string): string {
  return url.replace(TRAILING_SLASHES_REGEX, "");
}

export function getApiBaseUrl(): string {
  if (isClerkFreeRun()) {
    return stripTrailingSlashes(localTrustedApiBaseUrl());
  }

  if (process.env.API_BASE_URL) {
    return stripTrailingSlashes(process.env.API_BASE_URL);
  }

  const baseUrl = stripTrailingSlashes(
    process.env.BASE_URL ?? LOCAL_APP_ORIGIN
  );

  if (baseUrl === LOCAL_APP_ORIGIN) {
    return LOCAL_API_ORIGIN;
  }

  if (baseUrl === APP_STAGE_ORIGIN) {
    return API_STAGE_ORIGIN;
  }

  if (baseUrl === APP_PROD_ORIGIN) {
    return API_PROD_ORIGIN;
  }

  const url = new URL(baseUrl);

  if (
    url.hostname.includes(".preview.") &&
    APP_PREVIEW_ALIAS_REGEX.test(url.hostname)
  ) {
    return `${url.protocol}//${url.hostname.replace(APP_PREFIX_REGEX, "api-")}`;
  }

  throw new Error(
    `Could not resolve API base URL from BASE_URL=${baseUrl}. ` +
      "Set API_BASE_URL explicitly for deployment-hash previews."
  );
}
