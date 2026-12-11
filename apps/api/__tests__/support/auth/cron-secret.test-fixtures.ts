export const CRON_SECRET_REJECTED_EVENT = "cron_secret_rejected";

export const CRON_TEST_LOG_TAG = "[unit-test]";
export const CRON_TEST_OTHER_LOG_TAG = "[unit-test-other-route]";
export const CRON_TEST_SECRET = "correct-horse-battery-staple";

export function makeCronRequest(authHeader?: string): Request {
  return new Request("http://localhost/cron/whatever", {
    headers: authHeader ? { authorization: authHeader } : {},
  });
}
