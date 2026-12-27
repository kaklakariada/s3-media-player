/**
 * Messages for the browser console. Each part of the app has its own prefix,
 * e.g. "[Auth]", so that they can be filtered.
 *
 * Never log secrets: no tokens, no credentials and no presigned URLs, because
 * the URL contains the signature. Log S3 keys, times and counts only.
 */
export interface Log {
    info(message: string): void;
    warn(message: string): void;
}

export function createLog(prefix: string): Log {
    return {
        info: (message) => console.log(`[${prefix}] ${message}`),
        warn: (message) => console.warn(`[${prefix}] ${message}`),
    };
}

/** The local time of day of a moment in time (epoch milliseconds), e.g. "14:32:10". */
export function clockTime(epochMs: number): string {
    return new Date(epochMs).toLocaleTimeString('en-GB');
}

/** A short duration for humans, e.g. "45 s" or "14 min". */
export function describeDuration(ms: number): string {
    const seconds = Math.round(ms / 1000);
    return seconds < 120 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}
