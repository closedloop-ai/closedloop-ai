import { FixedWindowRateLimiter } from "@/lib/fixed-window-rate-limiter";

export const registrationLimiter = new FixedWindowRateLimiter({
  maxRequests: 30,
});
export const reportLimiter = new FixedWindowRateLimiter({ maxRequests: 30 });
