import { afterEach, describe, expect, it, vi } from 'vitest';
import { MediaSessionCallbacks, MediaSessionController } from './media-session';

const callbacks = (): MediaSessionCallbacks => ({
    onPlay: vi.fn(),
    onPause: vi.fn(),
    onPrevious: vi.fn(),
    onNext: vi.fn(),
    onSeek: vi.fn(),
});

function fakeSession(): {
    session: MediaSession;
    handlers: Map<MediaSessionAction, MediaSessionActionHandler>;
    setPositionState: ReturnType<typeof vi.fn>;
} {
    const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>();
    const setPositionState = vi.fn();
    const session = {
        metadata: null,
        playbackState: 'none',
        setActionHandler: vi.fn((action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
            if (handler) handlers.set(action, handler);
        }),
        setPositionState,
    } as unknown as MediaSession;
    return { session, handlers, setPositionState };
}

describe('MediaSessionController', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('publishes track metadata and clears it', () => {
        const { session } = fakeSession();
        const controller = new MediaSessionController(callbacks(), session);

        controller.setTrack('music/track.mp3');
        expect(session.metadata?.title).toBe('track.mp3');

        controller.clear();
        expect(session.metadata).toBeNull();
        expect(session.playbackState).toBe('none');
    });

    it('publishes playback state', () => {
        const { session } = fakeSession();
        const controller = new MediaSessionController(callbacks(), session);

        controller.setPlaybackState(true);
        expect(session.playbackState).toBe('playing');

        controller.setPlaybackState(false);
        expect(session.playbackState).toBe('paused');
    });

    it('publishes valid position state and ignores invalid values', () => {
        const { session, setPositionState } = fakeSession();
        const controller = new MediaSessionController(callbacks(), session);

        controller.setPosition(2, 1, 1);
        expect(setPositionState).toHaveBeenCalledWith({
            duration: 2,
            playbackRate: 1,
            position: 1,
        });

        controller.setPosition(2, 3, 1);
        expect(setPositionState).toHaveBeenLastCalledWith({
            duration: 2,
            playbackRate: 1,
            position: 2,
        });

        controller.setPosition(0, 0, 1);
        controller.setPosition(2, Number.NaN, 1);
        controller.setPosition(2, 1, 0);
        expect(setPositionState).toHaveBeenCalledTimes(2);
    });

    it('handles system media actions', () => {
        const { session, handlers } = fakeSession();
        const onCallbacks = callbacks();
        new MediaSessionController(onCallbacks, session);

        expect([...handlers.keys()]).toEqual(expect.arrayContaining([
            'play', 'pause', 'previoustrack', 'nexttrack', 'seekbackward', 'seekforward', 'seekto',
        ]));

        handlers.get('play')?.({ action: 'play' });
        handlers.get('pause')?.({ action: 'pause' });
        handlers.get('previoustrack')?.({ action: 'previoustrack' });
        handlers.get('nexttrack')?.({ action: 'nexttrack' });
        handlers.get('seekbackward')?.({ action: 'seekbackward', seekOffset: 5 });
        handlers.get('seekforward')?.({ action: 'seekforward' });
        handlers.get('seekto')?.({ action: 'seekto', seekTime: 1.5 });

        expect(onCallbacks.onPlay).toHaveBeenCalledOnce();
        expect(onCallbacks.onPause).toHaveBeenCalledOnce();
        expect(onCallbacks.onPrevious).toHaveBeenCalledOnce();
        expect(onCallbacks.onNext).toHaveBeenCalledOnce();
        expect(onCallbacks.onSeek).toHaveBeenNthCalledWith(1, -5);
        expect(onCallbacks.onSeek).toHaveBeenNthCalledWith(2, 10);
        expect(onCallbacks.onSeek).toHaveBeenNthCalledWith(3, 1.5);
    });

    it('ignores unsupported actions', () => {
        const { session } = fakeSession();
        vi.mocked(session.setActionHandler).mockImplementation((action) => {
            if (action === 'seekto') throw new DOMException('Unsupported', 'NotSupportedError');
        });

        expect(() => new MediaSessionController(callbacks(), session)).not.toThrow();
    });
});
