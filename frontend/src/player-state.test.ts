import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioPlayer } from './player';
import { readPlayerState, savePlayerState, writePlayerState } from './player-state';
import { FakeS3Browser } from './test/fakes';

const KEY = 's3-media-player:state';

describe('player state in localStorage', () => {
    // Other test files share the storage of the browser
    beforeEach(() => localStorage.clear());

    afterEach(() => {
        localStorage.clear();
        vi.restoreAllMocks();
    });

    describe('readPlayerState', () => {
        it('returns null when nothing was saved', () => {
            expect(readPlayerState()).toBeNull();
        });

        it('returns what writePlayerState saved', () => {
            const state = { volume: 0.5, trackKey: 'music/a.mp3', currentTime: 12.5, wasPlaying: true };

            writePlayerState(state);

            expect(readPlayerState()).toEqual(state);
        });

        it.each(['not json', '{"volume":', '', 'null', '[]'])('returns null or defaults for the damaged value %j', (raw) => {
            localStorage.setItem(KEY, raw);

            const state = readPlayerState();

            // Whatever was stored, the caller gets a usable state or none at all
            expect(state === null || (state.volume === 1 && state.trackKey === null && state.currentTime === 0 && !state.wasPlaying)).toBe(true);
        });

        it('uses defaults for values of the wrong type', () => {
            localStorage.setItem(KEY, JSON.stringify({ volume: 'loud', trackKey: 42, currentTime: '3', wasPlaying: 'yes' }));

            expect(readPlayerState()).toEqual({ volume: 1, trackKey: null, currentTime: 0, wasPlaying: false });
        });

        it('limits the volume to 0..1 and the position to 0 or more', () => {
            localStorage.setItem(KEY, JSON.stringify({ volume: 7, currentTime: -5 }));
            expect(readPlayerState()).toMatchObject({ volume: 1, currentTime: 0 });

            localStorage.setItem(KEY, JSON.stringify({ volume: -2 }));
            expect(readPlayerState()).toMatchObject({ volume: 0 });
        });

        it('returns null when the storage cannot be read', () => {
            vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
                throw new DOMException('Denied', 'SecurityError');
            });

            expect(readPlayerState()).toBeNull();
        });
    });

    describe('writePlayerState', () => {
        it('ignores a storage that cannot be written, e.g. in private mode or when it is full', () => {
            vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
                throw new DOMException('Full', 'QuotaExceededError');
            });

            expect(() => writePlayerState({ volume: 1, trackKey: null, currentTime: 0, wasPlaying: false })).not.toThrow();
        });
    });

    describe('savePlayerState', () => {
        it('saves the volume, and the track once it is loaded', async () => {
            const player = new AudioPlayer(new FakeS3Browser().asS3Browser());
            player.setVolume(0.25);
            await player.restore('a/b.mp3', 1, false);

            savePlayerState(player);
            player.stop();

            expect(readPlayerState()).toEqual({ volume: 0.25, trackKey: 'a/b.mp3', currentTime: expect.closeTo(1, 1) as number, wasPlaying: false });
        });

        it('keeps the saved track and position when no track is loaded', () => {
            writePlayerState({ volume: 1, trackKey: 'a.mp3', currentTime: 30, wasPlaying: true });
            const player = new AudioPlayer(new FakeS3Browser().asS3Browser());
            player.setVolume(0.5);

            savePlayerState(player);

            expect(readPlayerState()).toEqual({ volume: 0.5, trackKey: 'a.mp3', currentTime: 30, wasPlaying: true });
        });
    });
});
