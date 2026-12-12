import { SessionExpiredError } from './auth';
import { S3Browser } from './s3';

/** How long to wait for the audio element to load a track. */
const LOAD_TIMEOUT_MS = 30_000;

/**
 * How long before URL expiry we fetch a replacement.
 * 5 minutes gives plenty of time even on slow connections.
 */
const REFRESH_BEFORE_EXPIRY_MS = 5 * 60 * 1000;

/** Shortest wait before a refresh, so that short-lived URLs cannot cause a refresh loop. */
const MIN_REFRESH_DELAY_MS = 5000;

/** Wait before a failed URL refresh is tried again. */
const REFRESH_RETRY_DELAY_MS = 30_000;

/** How many URL refreshes in a row may fail before the player gives up. */
const MAX_REFRESH_FAILURES = 3;

/** How often in a row playback errors are answered with a new URL. */
const MAX_ERROR_RECOVERIES = 2;

/** Playback this far past a recovery counts as working again. */
const RECOVERY_PROOF_SECONDS = 5;

/**
 * Wraps an HTMLAudioElement and adds:
 *  - async play-by-S3-key (fetches presigned URL automatically)
 *  - background URL refresh so playback never hits an expired URL
 *
 * URL refresh strategy:
 *   1. On play(), presign a URL. It reports when it expires.
 *   2. Schedule a timer to fire REFRESH_BEFORE_EXPIRY_MS before that.
 *      Short-lived URLs are refreshed halfway, but not sooner than
 *      MIN_REFRESH_DELAY_MS.
 *   3. On the timer: presign a new URL, save playback position, swap src,
 *      restore position, resume if was playing.
 *   4. The timer re-arms itself after each refresh so sessions of any
 *      length are supported. A failed refresh is retried after
 *      REFRESH_RETRY_DELAY_MS, up to MAX_REFRESH_FAILURES in a row. Then
 *      onError is called. If the session has expired, onSessionExpired is
 *      called at once.
 *   5. If playback fails anyway, e.g. because the URL expired early, the
 *      URL is replaced and playback continues at the same position, up to
 *      MAX_ERROR_RECOVERIES times in a row. Then onError is called. Errors
 *      that a new URL cannot fix, like decoding errors, call onError at once.
 */
export class AudioPlayer {
    private readonly audio = new Audio();
    private currentKey: string | null = null;
    private refreshTimer: ReturnType<typeof setTimeout> | null = null;
    private urlExpiresAt = 0;
    /** Incremented by every load, refresh and stop, see startGeneration(). */
    private generation = 0;
    private abortWait: (() => void) | null = null;
    private loading = false;
    private errorRecoveries = 0;
    private refreshFailures = 0;
    private recoveryPosition = 0;

    // Callbacks wired by the UI layer
    onStateChange: (() => void) | null = null;
    onTimeUpdate: (() => void) | null = null;
    onEnded: (() => void) | null = null;
    /** Playback failed and could not be recovered. */
    onError: ((error: Error) => void) | null = null;
    /** The session has expired, so no new URL can be signed. The user has to sign in again. */
    onSessionExpired: (() => void) | null = null;

    constructor(private readonly s3: S3Browser) {
        this.audio.preload = 'metadata';
        this.audio.addEventListener('ended', () => this.onEnded?.());
        this.audio.addEventListener('timeupdate', () => {
            if (this.errorRecoveries > 0 && this.audio.currentTime > this.recoveryPosition + RECOVERY_PROOF_SECONDS) {
                this.errorRecoveries = 0;
            }
            this.onTimeUpdate?.();
        });
        // Loading another source resets the position and the duration, which is not always
        // reported by a timeupdate event
        this.audio.addEventListener('emptied', () => this.onTimeUpdate?.());
        this.audio.addEventListener('error', () => this.recoverFromError());
        this.audio.addEventListener('play', () => this.onStateChange?.());
        this.audio.addEventListener('pause', () => this.onStateChange?.());
    }

    /** Loads and starts playing the S3 object at `key`. */
    async play(key: string): Promise<void> {
        await this.loadTrack(key, 0, true);
    }

    /**
     * Loads a track at a saved position and optionally starts playback.
     * Used to restore state after page reload or re-login.
     * Resolves to false if a newer load or stop() replaced this one, so that
     * the track was not restored. Then it is not an error either.
     */
    async restore(key: string, atSeconds: number, autoplay: boolean): Promise<boolean> {
        return this.loadTrack(key, atSeconds, autoplay);
    }

    pause(): void {
        this.audio.pause();
    }

    /** Rejects if the browser refuses to play, e.g. because of its autoplay policy. */
    async resume(): Promise<void> {
        await this.audio.play();
        if (this.currentKey && this.refreshTimer === null) {
            this.scheduleRefresh();
        }
    }

    stop(): void {
        this.startGeneration();
        this.audio.pause();
        // Setting src to '' would raise an error event
        this.audio.removeAttribute('src');
        this.audio.load();
        this.currentKey = null;
        this.urlExpiresAt = 0;
        this.onStateChange?.();
    }

    seekTo(seconds: number): void {
        this.audio.currentTime = seconds;
    }

    seekToPct(pct: number): void {
        const d = this.audio.duration;
        if (Number.isFinite(d) && d > 0) {
            this.audio.currentTime = d * pct;
        }
    }

    setVolume(level: number): void {
        this.audio.volume = clampVolume(level);
    }

    get volume(): number {
        return this.audio.volume;
    }

    /** True while a track is being loaded and the position is not yet valid. */
    get isLoading(): boolean {
        return this.loading;
    }

    get isPlaying(): boolean {
        return !this.audio.paused;
    }

    get currentTrackKey(): string | null {
        return this.currentKey;
    }

    get currentTime(): number {
        return this.audio.currentTime;
    }

    get duration(): number {
        return this.audio.duration ?? 0;
    }

    // -------------------------------------------------------------------------
    // Presigned URL refresh
    // -------------------------------------------------------------------------

    /**
     * Starts a new generation, which makes every running load or refresh
     * stale. They notice after their next await and stop without touching
     * the audio element.
     */
    private startGeneration(): number {
        this.generation++;
        this.abortWait?.();
        this.cancelRefreshTimer();
        this.loading = false;
        return this.generation;
    }

    /** Resolves to false if a newer load or stop() made this one stale. */
    private async loadTrack(key: string, atSeconds: number, autoplay: boolean): Promise<boolean> {
        const generation = this.startGeneration();
        this.loading = true;
        this.currentKey = key;
        this.errorRecoveries = 0;
        this.refreshFailures = 0;

        try {
            const { url, expiresAt } = await this.s3.presignUrl(key);
            if (generation !== this.generation) return false;

            return await this.loadUrl(url, expiresAt, atSeconds, autoplay, generation);
        } catch (err) {
            // The failure of a track that was replaced is of no interest
            if (generation !== this.generation) return false;
            throw err;
        } finally {
            // A failed load leaves nothing that could be saved
            if (generation === this.generation) this.loading = false;
        }
    }

    /**
     * Sets the audio source and optionally resumes playback at `atSeconds`.
     * Returns false without effect if a newer load or stop() made `generation` stale.
     */
    private async loadUrl(url: string, expiresAt: number, atSeconds: number, autoplay: boolean, generation: number): Promise<boolean> {
        this.urlExpiresAt = expiresAt;

        this.audio.src = url;
        this.audio.load();

        if (!(await this.waitForMetadata())) return false;

        if (Number.isFinite(atSeconds) && atSeconds > 0) {
            this.audio.currentTime = atSeconds;
        }

        if (autoplay) {
            await this.audio.play();
            if (generation !== this.generation) return false;
        }

        this.loading = false;
        this.refreshFailures = 0;
        this.scheduleRefresh();
        this.onStateChange?.();
        return true;
    }

    /**
     * Waits until the audio element knows the duration, so that seeking works.
     * Resolves to false if a newer generation aborted the wait. Rejects if the
     * media cannot be loaded or does not respond in time.
     */
    private waitForMetadata(): Promise<boolean> {
        return new Promise<boolean>((resolve, reject) => {
            const timer = setTimeout(() => finish(new Error('Timed out while loading the media')), LOAD_TIMEOUT_MS);
            const finish = (result: boolean | Error) => {
                clearTimeout(timer);
                this.audio.removeEventListener('loadedmetadata', onReady);
                this.audio.removeEventListener('error', onError);
                this.abortWait = null;
                if (result instanceof Error) reject(result);
                else resolve(result);
            };
            const onReady = () => finish(true);
            const onError = () => finish(new Error(this.audio.error?.message || 'The media could not be loaded'));
            this.audio.addEventListener('loadedmetadata', onReady);
            this.audio.addEventListener('error', onError);
            this.abortWait = () => finish(false);
        });
    }

    private scheduleRefresh(): void {
        this.cancelRefreshTimer();
        const msLeft = this.urlExpiresAt - Date.now();
        // Refresh early, but at most halfway through a short-lived URL
        const margin = Math.min(REFRESH_BEFORE_EXPIRY_MS, msLeft / 2);
        const msUntilRefresh = Math.max(msLeft - margin, MIN_REFRESH_DELAY_MS);
        this.refreshTimer = setTimeout(() => void this.refreshUrl(), msUntilRefresh);
    }

    private async refreshUrl(): Promise<void> {
        this.refreshTimer = null;
        const key = this.currentKey;
        if (!key) return;
        const generation = this.startGeneration();
        this.loading = true;

        console.log('[AudioPlayer] Refreshing presigned URL for', key);

        const wasPlaying = this.isPlaying;
        const savedTime = this.audio.currentTime;

        try {
            const { url: newUrl, expiresAt } = await this.s3.presignUrl(key);
            if (generation !== this.generation) return;

            // Swap URL while preserving playback position.
            // The browser will briefly buffer before resuming.
            await this.loadUrl(newUrl, expiresAt, savedTime, wasPlaying, generation);
        } catch (err) {
            if (generation !== this.generation) return;
            this.loading = false;
            console.error('[AudioPlayer] URL refresh failed', err);
            this.refreshFailures++;
            if (err instanceof SessionExpiredError) {
                this.onSessionExpired?.();
            } else if (this.refreshFailures >= MAX_REFRESH_FAILURES) {
                this.onError?.(err instanceof Error ? err : new Error(String(err)));
            } else {
                this.refreshTimer = setTimeout(() => void this.refreshUrl(), REFRESH_RETRY_DELAY_MS);
            }
        }
    }

    /**
     * Replaces the URL after a playback error, e.g. when the URL has expired
     * early, and continues at the same position. Gives up after
     * MAX_ERROR_RECOVERIES attempts without progress.
     */
    private recoverFromError(): void {
        // Errors while loading reject the load. Errors without a track are leftovers.
        if (this.loading || !this.currentKey) return;

        const failure = new Error(this.audio.error?.message || 'Playback failed');
        const code = this.audio.error?.code;
        if (code === MediaError.MEDIA_ERR_ABORTED) return;
        // A new URL cannot fix a failure to decode or to output the audio, e.g.
        // Firefox reports a missing audio device as a decode error
        if (code === MediaError.MEDIA_ERR_DECODE || this.errorRecoveries >= MAX_ERROR_RECOVERIES) {
            this.onError?.(failure);
            return;
        }
        this.errorRecoveries++;
        this.recoveryPosition = this.audio.currentTime;
        void this.refreshUrl();
    }

    private cancelRefreshTimer(): void {
        if (this.refreshTimer !== null) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
    }
}

export function clampVolume(level: number): number {
    return Math.min(1, Math.max(0, level));
}
