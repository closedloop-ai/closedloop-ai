import { FixedWindowRateLimiter } from "@/lib/fixed-window-rate-limiter";

export class TranscriptRateLimiter extends FixedWindowRateLimiter {}

export const transcriptRateLimiter = new TranscriptRateLimiter();
