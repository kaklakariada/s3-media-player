import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionExpiredError } from './auth';
import { AudioPlayer } from './player';
import { AUDIO_URL, FakeS3Browser } from './test/fakes';
import { loggedLines } from './test/logs';

/**
 * Time that a browser may need until the audio clock runs, which a few tests
 * wait for. On a CI runner the audio output is a virtual one and starts late.
 */
const CLOCK_TIMEOUT = { timeout: 10_000 };

describe('AudioPlayer volume', () => {
    const volumeAfterSetting = (level: number) => {
        const player = new AudioPlayer(new FakeS3Browser().asS3Browser());
        player.setVolume(level);
        return player.volume;
    };

    it('clamps values below range to 0', () => {
        expect(volumeAfterSetting(-0.5)).toBe(0);
    });

    it('returns values within range unchanged', () => {
        expect(volumeAfterSetting(0)).toBe(0);
        expect(volumeAfterSetting(0.25)).toBe(0.25);
        expect(volumeAfterSetting(1)).toBe(1);
    });

    it('clamps values above range to 1', () => {
        expect(volumeAfterSetting(1.5)).toBe(1);
    });
});

describe('AudioPlayer', () => {
    const KEY = 'music/track.mp3';
    let s3: FakeS3Browser;
    let player: AudioPlayer;

    beforeEach(() => {
        s3 = new FakeS3Browser();
        player = new AudioPlayer(s3.asS3Browser());
    });

    afterEach(() => {
        player.stop();
        vi.restoreAllMocks();
    });

    it('loads and plays a track', async () => {
        await player.play(KEY);

        expect(player.currentTrackKey).toBe(KEY);
        expect(player.isPlaying).toBe(true);
        expect(player.duration).toBeCloseTo(2, 0);
        await expect.poll(() => player.currentTime, CLOCK_TIMEOUT).toBeGreaterThan(0);
    });

    it('reports a duration of 0 until a track is loaded', async () => {
        expect(player.duration).toBe(0);

        await player.restore(KEY, 0, false);

        expect(player.duration).toBeCloseTo(2, 0);
    });

    it('restores a position without starting playback', async () => {
        await player.restore(KEY, 1, false);

        expect(player.isPlaying).toBe(false);
        expect(player.currentTime).toBeCloseTo(1, 1);
    });

    it('reports whether a restore was replaced by another load', async () => {
        let release!: () => void;
        const presign = s3.presign;
        s3.presign = (key) => key === 'old.mp3' ? new Promise((resolve) => { release = () => resolve(AUDIO_URL); }) : presign(key);
        const restored = player.restore('old.mp3', 1, false);
        await expect.poll(() => release).toBeDefined();

        await player.play(KEY);
        release();

        await expect(restored).resolves.toBe(false);
        await expect(player.restore(KEY, 1, false)).resolves.toBe(true);
    });

    it('does not report the failure of a load that was replaced by another load', async () => {
        let fail!: () => void;
        const presign = s3.presign;
        s3.presign = (key) => key === 'old.mp3' ? new Promise((_, reject) => { fail = () => reject(new Error('Gone')); }) : presign(key);
        const old = player.play('old.mp3');
        await expect.poll(() => fail).toBeDefined();

        await player.play(KEY);
        fail();

        await expect(old).resolves.toBeUndefined();
    });

    it('reports the end of a track', async () => {
        const onEnded = vi.fn();
        player.onEnded = onEnded;

        await player.restore(KEY, 1.8, true);

        await expect.poll(() => onEnded.mock.calls.length, CLOCK_TIMEOUT).toBe(1);
    });

    it('forgets the track when stopped', async () => {
        await player.play(KEY);

        player.stop();

        expect(player.currentTrackKey).toBeNull();
        expect(player.isPlaying).toBe(false);
    });

    it('rejects when presigning fails', async () => {
        s3.presign = () => Promise.reject(new Error('Access denied'));

        await expect(player.play(KEY)).rejects.toThrow('Access denied');
    });

    it('rejects when the browser blocks playback', async () => {
        vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new DOMException('Blocked', 'NotAllowedError'));

        await expect(player.play(KEY)).rejects.toThrow('Blocked');
    });

    it('rejects when the file does not exist', async () => {
        s3.presign = async () => `${AUDIO_URL}-missing.mp3`;

        await expect(player.play(KEY)).rejects.toThrow();
        expect(player.isPlaying).toBe(false);
    });

    it('rejects when the media does not respond in time', async () => {
        vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            const outcome = player.play(KEY).then(() => 'resolved', (err: Error) => err.message);
            await vi.advanceTimersByTimeAsync(31_000);

            expect(await outcome).toBe('Timed out while loading the media');
        } finally {
            vi.useRealTimers();
        }
    });

    it('plays again after a failed load', async () => {
        s3.presign = async () => `${AUDIO_URL}-missing.mp3`;
        await expect(player.play(KEY)).rejects.toThrow();

        s3.presign = async () => AUDIO_URL;
        await player.play(KEY);

        expect(player.isPlaying).toBe(true);
    });

    it('is loading from the request until the track is ready', async () => {
        let release!: () => void;
        s3.presign = () => new Promise((resolve) => { release = () => resolve(AUDIO_URL); });

        const playing = player.restore(KEY, 1, false);
        expect(player.isLoading).toBe(true);
        release();
        await playing;

        expect(player.isLoading).toBe(false);
    });

    it('is not loading after a failed load or stop()', async () => {
        s3.presign = async () => `${AUDIO_URL}-missing.mp3`;
        await expect(player.play(KEY)).rejects.toThrow();
        expect(player.isLoading).toBe(false);

        s3.presign = () => new Promise(() => {});
        void player.play(KEY);
        expect(player.isLoading).toBe(true);
        player.stop();
        expect(player.isLoading).toBe(false);
    });

    it('resumes a paused track', async () => {
        await player.restore(KEY, 0.5, false);

        await player.resume();

        expect(player.isPlaying).toBe(true);
    });

    it('rejects resuming when the browser blocks playback', async () => {
        await player.restore(KEY, 0.5, false);
        vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new DOMException('Blocked', 'NotAllowedError'));

        await expect(player.resume()).rejects.toThrow('Blocked');
    });

    it('raises no audio error when stopped', async () => {
        // Collects the audio element that the player creates
        const proto = HTMLMediaElement.prototype;
        const addListener = proto.addEventListener;
        const elements = new Set<HTMLMediaElement>();
        vi.spyOn(proto, 'addEventListener').mockImplementation(function (this: HTMLMediaElement, ...args: Parameters<typeof addListener>) {
            elements.add(this);
            return addListener.apply(this, args);
        });
        const player = new AudioPlayer(s3.asS3Browser());
        const errors: Event[] = [];
        elements.forEach((audio) => audio.addEventListener('error', (e) => errors.push(e)));
        await player.play(KEY);

        player.stop();
        await new Promise((resolve) => setTimeout(resolve, 200));

        expect(elements.size).toBe(1);
        expect(errors).toEqual([]);
    });

    describe('URL expiry', () => {
        function countPresigns(): { count: () => number } {
            let calls = 0;
            const presign = s3.presign;
            s3.presign = (key) => { calls++; return presign(key); };
            return { count: () => calls };
        }

        it('refreshes the URL shortly before it expires', async () => {
            s3.lifetimeMs = 20 * 60_000;
            const presigns = countPresigns();
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
            try {
                await player.play(KEY);

                await vi.advanceTimersByTimeAsync(14 * 60_000);
                expect(presigns.count()).toBe(1);
                // Only just past the refresh, before the 30 s load timeout of the refresh
                await vi.advanceTimersByTimeAsync(60_100);

                await expect.poll(() => presigns.count()).toBe(2);
            } finally {
                vi.useRealTimers();
            }
        });

        it('refreshes a short-lived URL halfway', async () => {
            s3.lifetimeMs = 8 * 60_000;
            const presigns = countPresigns();
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
            try {
                await player.play(KEY);

                await vi.advanceTimersByTimeAsync(3 * 60_000);
                expect(presigns.count()).toBe(1);
                await vi.advanceTimersByTimeAsync(61_000);

                await expect.poll(() => presigns.count()).toBe(2);
            } finally {
                vi.useRealTimers();
            }
        });

        describe('failed refresh', () => {
            const FIRST_REFRESH_MS = 15 * 60_000 + 1000;

            /** Presigning works for the first URL only, then fails with `error`. */
            function failAfterFirstPresign(error: Error): { count: () => number } {
                let calls = 0;
                const presign = s3.presign;
                s3.presign = (key) => (++calls > 1 ? Promise.reject(error) : presign(key));
                return { count: () => calls };
            }

            it('retries a few times, then reports the error', async () => {
                s3.lifetimeMs = 20 * 60_000;
                const presigns = failAfterFirstPresign(new Error('Network down'));
                const onError = vi.fn();
                player.onError = onError;
                vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
                try {
                    await player.play(KEY);

                    await vi.advanceTimersByTimeAsync(FIRST_REFRESH_MS);
                    await vi.advanceTimersByTimeAsync(10 * 30_000);

                    expect(presigns.count()).toBe(4);
                    expect(onError).toHaveBeenCalledTimes(1);
                    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Network down' }));
                } finally {
                    vi.useRealTimers();
                }
            });

            it('continues at the same position when a retry succeeds after the new URL failed to load', async () => {
                s3.lifetimeMs = 20 * 60_000;
                let calls = 0;
                s3.presign = async () => (++calls === 2 ? `${AUDIO_URL}-missing.mp3` : AUDIO_URL);
                vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
                try {
                    await player.restore(KEY, 1, true);

                    await vi.advanceTimersByTimeAsync(FIRST_REFRESH_MS);
                    await expect.poll(() => loggedLines().join('\n')).toContain('retry 1 of 2');
                    // The position of the failed load must not be saved
                    expect(player.isLoading).toBe(true);
                    await vi.advanceTimersByTimeAsync(30_000);
                    await expect.poll(() => player.isLoading).toBe(false);

                    expect(calls).toBe(3);
                    expect(player.currentTime).toBeGreaterThan(0.9);
                    expect(player.isPlaying).toBe(true);
                } finally {
                    vi.useRealTimers();
                }
            });

            it('reports an expired session at once, without retrying', async () => {
                s3.lifetimeMs = 20 * 60_000;
                const presigns = failAfterFirstPresign(new SessionExpiredError());
                const onSessionExpired = vi.fn();
                const onError = vi.fn();
                player.onSessionExpired = onSessionExpired;
                player.onError = onError;
                vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
                try {
                    await player.play(KEY);

                    await vi.advanceTimersByTimeAsync(FIRST_REFRESH_MS);
                    await vi.advanceTimersByTimeAsync(10 * 30_000);

                    expect(presigns.count()).toBe(2);
                    expect(onSessionExpired).toHaveBeenCalledTimes(1);
                    expect(onError).not.toHaveBeenCalled();
                } finally {
                    vi.useRealTimers();
                }
            });
        });

        describe('log messages', () => {
            const urlLines = () => loggedLines().filter((line) => line.startsWith('[AudioPlayer]'));

            it('logs a new URL with its key, expiry and reason, and when the next refresh is due', async () => {
                s3.lifetimeMs = 20 * 60_000;

                await player.play(KEY);

                expect(urlLines()).toEqual([
                    expect.stringMatching(/^\[AudioPlayer\] Signed a URL for music\/track\.mp3, valid until \d\d:\d\d:\d\d \(reason: new track\)$/),
                    expect.stringMatching(/^\[AudioPlayer\] Will refresh the URL for music\/track\.mp3 at \d\d:\d\d:\d\d \(in 15 min\)$/),
                ]);
            });

            it('logs the reason of a restore', async () => {
                await player.restore(KEY, 1, false);

                expect(urlLines()[0]).toMatch(/\(reason: restore\)$/);
            });

            it('logs a scheduled refresh', async () => {
                s3.lifetimeMs = 20 * 60_000;
                vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
                try {
                    await player.play(KEY);

                    await vi.advanceTimersByTimeAsync(15 * 60_000 + 1000);

                    await expect.poll(() => urlLines().filter((line) => line.includes('(reason: scheduled refresh)'))).toHaveLength(1);
                } finally {
                    vi.useRealTimers();
                }
            });

            it('logs the retries of a failed refresh, and giving up', async () => {
                s3.lifetimeMs = 20 * 60_000;
                let calls = 0;
                const presign = s3.presign;
                s3.presign = (key) => (++calls > 1 ? Promise.reject(new Error('Network down')) : presign(key));
                player.onError = () => {};
                vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
                try {
                    await player.play(KEY);

                    await vi.advanceTimersByTimeAsync(15 * 60_000 + 1000);
                    await vi.advanceTimersByTimeAsync(10 * 30_000);

                    const lines = urlLines().join('\n');
                    expect(lines).toContain('Refreshing the URL for music/track.mp3 failed (Network down), retry 1 of 2 in 30 s');
                    expect(lines).toContain('Refreshing the URL for music/track.mp3 failed (Network down), retry 2 of 2 in 30 s');
                    expect(lines).toContain('failed 3 times in a row, giving up: Network down');
                } finally {
                    vi.useRealTimers();
                }
            });

            it('logs that the session has expired', async () => {
                s3.lifetimeMs = 20 * 60_000;
                let calls = 0;
                const presign = s3.presign;
                s3.presign = (key) => (++calls > 1 ? Promise.reject(new SessionExpiredError()) : presign(key));
                vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
                try {
                    await player.play(KEY);

                    await vi.advanceTimersByTimeAsync(15 * 60_000 + 1000);

                    expect(urlLines()).toContain('[AudioPlayer] Refreshing the URL for music/track.mp3 failed, the session has expired');
                } finally {
                    vi.useRealTimers();
                }
            });

            it('never logs the URL', async () => {
                await player.play(KEY);
                await player.restore(KEY, 1, false);

                expect(loggedLines().join('\n')).not.toContain(AUDIO_URL);
            });
        });

        it('does not refresh in a loop when the URL is about to expire', async () => {
            s3.lifetimeMs = 1000;
            const presigns = countPresigns();

            await player.play(KEY);
            await new Promise((resolve) => setTimeout(resolve, 500));

            expect(presigns.count()).toBe(1);
        });
    });

    describe('playback errors', () => {
        const elements = new Set<HTMLMediaElement>();
        const audio = () => [...elements][0];
        let presigns: number;
        let player: AudioPlayer;

        beforeEach(() => {
            // Collects the audio element that the player creates
            const proto = HTMLMediaElement.prototype;
            const addListener = proto.addEventListener;
            vi.spyOn(proto, 'addEventListener').mockImplementation(function (this: HTMLMediaElement, ...args: Parameters<typeof addListener>) {
                elements.add(this);
                return addListener.apply(this, args);
            });
            elements.clear();
            presigns = 0;
            s3.presign = async () => { presigns++; return AUDIO_URL; };
            player = new AudioPlayer(s3.asS3Browser());
        });

        afterEach(() => player.stop());

        async function failAndWaitForRecovery(expectedPresigns: number): Promise<void> {
            audio().dispatchEvent(new Event('error'));
            await expect.poll(() => presigns).toBe(expectedPresigns);
            await expect.poll(() => player.isLoading).toBe(false);
        }

        it('logs the recovery from a playback error', async () => {
            await player.restore(KEY, 1, false);

            await failAndWaitForRecovery(2);

            expect(loggedLines()).toContainEqual(expect.stringMatching(/\(reason: recovery from a playback error \(1 of 2\)\)$/));
        });

        it('replaces the URL and continues at the same position', async () => {
            await player.restore(KEY, 1, false);

            await failAndWaitForRecovery(2);

            expect(player.currentTrackKey).toBe(KEY);
            expect(player.currentTime).toBeCloseTo(1, 1);
            expect(player.isPlaying).toBe(false);
        });

        it('resumes playback if the track was playing', async () => {
            // Independent of the real audio output, which fails on machines without one
            const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
            vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(false);
            await player.restore(KEY, 0.5, true);
            expect(play).toHaveBeenCalledTimes(1);

            await failAndWaitForRecovery(2);

            expect(play).toHaveBeenCalledTimes(2);
        });

        it('gives up after repeated errors without progress', async () => {
            const onError = vi.fn();
            player.onError = onError;
            await player.restore(KEY, 1, false);

            await failAndWaitForRecovery(2);
            await failAndWaitForRecovery(3);
            expect(onError).not.toHaveBeenCalled();
            audio().dispatchEvent(new Event('error'));
            await new Promise((resolve) => setTimeout(resolve, 100));

            expect(onError).toHaveBeenCalledTimes(1);
            expect(presigns).toBe(3);
        });

        it('allows new recoveries after playback made progress', async () => {
            const onError = vi.fn();
            player.onError = onError;
            await player.restore(KEY, 1, false);
            await failAndWaitForRecovery(2);
            await failAndWaitForRecovery(3);

            // Playback ran for a while, which the audio element reports with timeupdate events
            Object.defineProperty(audio(), 'currentTime', { value: 30, configurable: true });
            audio().dispatchEvent(new Event('timeupdate'));
            Reflect.deleteProperty(audio(), 'currentTime');
            await failAndWaitForRecovery(4);
            await failAndWaitForRecovery(5);

            expect(onError).not.toHaveBeenCalled();
        });

        function failWith(code: number, message: string): void {
            Object.defineProperty(audio(), 'error', { value: { code, message }, configurable: true });
            audio().dispatchEvent(new Event('error'));
            Reflect.deleteProperty(audio(), 'error');
        }

        it('replaces the URL after a network error', async () => {
            await player.restore(KEY, 1, false);

            failWith(MediaError.MEDIA_ERR_NETWORK, 'Forbidden');
            await expect.poll(() => presigns).toBe(2);
            await expect.poll(() => player.isLoading).toBe(false);

            expect(player.currentTime).toBeCloseTo(1, 1);
        });

        it('reports decoding errors without replacing the URL', async () => {
            const onError = vi.fn();
            player.onError = onError;
            await player.restore(KEY, 1, false);

            failWith(MediaError.MEDIA_ERR_DECODE, 'OnMediaSinkAudioError');
            await new Promise((resolve) => setTimeout(resolve, 100));

            expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'OnMediaSinkAudioError' }));
            expect(presigns).toBe(1);
        });

        it('ignores aborted loads', async () => {
            const onError = vi.fn();
            player.onError = onError;
            await player.restore(KEY, 1, false);

            failWith(MediaError.MEDIA_ERR_ABORTED, 'Aborted');
            await new Promise((resolve) => setTimeout(resolve, 100));

            expect(onError).not.toHaveBeenCalled();
            expect(presigns).toBe(1);
        });

        it('ignores errors without a track', async () => {
            await player.play(KEY);
            player.stop();

            audio().dispatchEvent(new Event('error'));
            await new Promise((resolve) => setTimeout(resolve, 100));

            expect(presigns).toBe(1);
        });
    });

    describe('races', () => {
        const OTHER = 'music/other.mp3';
        const urlOf = (key: string) => `${AUDIO_URL}?key=${encodeURIComponent(key)}`;
        let assigned: string[];

        beforeEach(() => {
            // Records every source the audio element is given, because the
            // key and the position alone cannot show which file is loaded.
            const proto = HTMLMediaElement.prototype;
            const setSrc = Object.getOwnPropertyDescriptor(proto, 'src')!.set!;
            assigned = [];
            vi.spyOn(proto, 'src', 'set').mockImplementation(function (this: HTMLMediaElement, value: string) {
                if (value) assigned.push(value);
                setSrc.call(this, value);
            });
            s3.presign = async (key) => urlOf(key);
        });

        function delayedPresign(): Map<string, () => void> {
            const release = new Map<string, () => void>();
            s3.presign = (key) => new Promise((resolve) => release.set(key, () => resolve(urlOf(key))));
            return release;
        }

        it('never loads a track that was replaced while presigning, even if it finishes last', async () => {
            const release = delayedPresign();
            const first = player.play(KEY);
            const second = player.play(OTHER);

            release.get(OTHER)!();
            await second;
            release.get(KEY)!();
            await first;

            expect(assigned).toEqual([urlOf(OTHER)]);
            expect(player.currentTrackKey).toBe(OTHER);
            expect(player.isPlaying).toBe(true);
        });

        it('never loads a track that was replaced while presigning, even if it finishes first', async () => {
            const release = delayedPresign();
            const first = player.play(KEY);
            const second = player.play(OTHER);

            release.get(KEY)!();
            await first;
            release.get(OTHER)!();
            await second;

            expect(assigned).toEqual([urlOf(OTHER)]);
            expect(player.isPlaying).toBe(true);
        });

        it('does not apply the position of a load that was replaced while waiting for the media', async () => {
            const first = player.restore(KEY, 1.5, false);
            await expect.poll(() => assigned.length).toBe(1);

            await player.play(OTHER);
            await first;

            expect(assigned).toEqual([urlOf(KEY), urlOf(OTHER)]);
            expect(player.currentTrackKey).toBe(OTHER);
            expect(player.isPlaying).toBe(true);
            expect(player.currentTime).toBeLessThan(1);
        });

        it('plays nothing after stop() while presigning', async () => {
            const release = delayedPresign();
            const loading = player.play(KEY);

            player.stop();
            release.get(KEY)!();
            await loading;

            expect(assigned).toEqual([]);
            expect(player.currentTrackKey).toBeNull();
            expect(player.isPlaying).toBe(false);
        });

        it('plays nothing after stop() while waiting for the media', async () => {
            const loading = player.play(KEY);
            await expect.poll(() => assigned.length).toBe(1);

            player.stop();
            await loading;

            expect(player.currentTrackKey).toBeNull();
            expect(player.isPlaying).toBe(false);
        });

        it('does not load the new URL of a refresh that was stopped', async () => {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
            try {
                await player.play(KEY);
                const release = delayedPresign();
                assigned.length = 0;

                // The refresh timer fires and waits for the new URL
                await vi.advanceTimersByTimeAsync(56 * 60 * 1000);
                expect(release.has(KEY)).toBe(true);
                player.stop();
                release.get(KEY)!();
                await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);

                expect(assigned).toEqual([]);
                expect(player.currentTrackKey).toBeNull();
            } finally {
                vi.useRealTimers();
            }
        });

        it('does not load the new URL of a refresh that was replaced by another track', async () => {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
            try {
                await player.play(KEY);
                const release = delayedPresign();
                assigned.length = 0;

                await vi.advanceTimersByTimeAsync(56 * 60 * 1000);
                const next = player.play(OTHER);
                release.get(OTHER)!();
                await next;
                release.get(KEY)!();
                await vi.advanceTimersByTimeAsync(1000);

                expect(assigned).toEqual([urlOf(OTHER)]);
            } finally {
                vi.useRealTimers();
            }
        });
    });

    it('rejects when the media cannot be loaded', async () => {
        s3.presign = async () => 'data:audio/mpeg;base64,AAAA';

        const outcome = await Promise.race([
            player.play(KEY).then(() => 'resolved', () => 'rejected'),
            new Promise((resolve) => setTimeout(() => resolve('pending'), 2000)),
        ]);

        expect(outcome).toBe('rejected');
    });
});
