import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioPlayer, clampVolume } from './player';
import { FakeS3Browser } from './test/fakes';

describe('clampVolume', () => {
    it('clamps values below range to 0', () => {
        expect(clampVolume(-0.5)).toBe(0);
    });

    it('returns values within range unchanged', () => {
        expect(clampVolume(0)).toBe(0);
        expect(clampVolume(0.25)).toBe(0.25);
        expect(clampVolume(1)).toBe(1);
    });

    it('clamps values above range to 1', () => {
        expect(clampVolume(1.5)).toBe(1);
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
        await expect.poll(() => player.currentTime).toBeGreaterThan(0);
    });

    it('restores a position without starting playback', async () => {
        await player.restore(KEY, 1, false);

        expect(player.isPlaying).toBe(false);
        expect(player.currentTime).toBeCloseTo(1, 1);
    });

    it('reports the end of a track', async () => {
        const onEnded = vi.fn();
        player.onEnded = onEnded;

        await player.restore(KEY, 1.8, true);

        await expect.poll(() => onEnded.mock.calls.length).toBe(1);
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

    // Known bug B4 in fix-plan.md: play() never settles. Change to `it` when fixed.
    it.fails('rejects when the media cannot be loaded', async () => {
        s3.presign = async () => 'data:audio/mpeg;base64,AAAA';

        const outcome = await Promise.race([
            player.play(KEY).then(() => 'resolved', () => 'rejected'),
            new Promise((resolve) => setTimeout(() => resolve('pending'), 2000)),
        ]);

        expect(outcome).toBe('rejected');
    });
});
