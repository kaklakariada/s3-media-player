import { basename } from './s3';

const DEFAULT_SEEK_SECONDS = 10;

export interface MediaSessionCallbacks {
    onPlay: () => void;
    onPause: () => void;
    onPrevious: () => void;
    onNext: () => void;
    onSeek: (seconds: number) => void;
}

/** Publishes playback state to browser/system media controls such as KDE. */
export class MediaSessionController {
    constructor(
        private readonly callbacks: MediaSessionCallbacks,
        private readonly session: MediaSession | null = currentMediaSession(),
    ) {
        this.configureActions();
    }

    setTrack(key: string): void {
        if (!this.session || typeof MediaMetadata === 'undefined') return;
        this.session.metadata = new MediaMetadata({ title: basename(key) });
    }

    setPlaybackState(playing: boolean): void {
        if (!this.session) return;
        this.session.playbackState = playing ? 'playing' : 'paused';
    }

    setPosition(duration: number, position: number, playbackRate: number): void {
        if (
            !this.session
            || typeof this.session.setPositionState !== 'function'
            || duration <= 0
            || !Number.isFinite(duration)
            || position < 0
            || !Number.isFinite(position)
            || playbackRate <= 0
            || !Number.isFinite(playbackRate)
        ) return;

        this.session.setPositionState({
            duration,
            playbackRate,
            position: Math.min(position, duration),
        });
    }

    clear(): void {
        if (!this.session) return;
        this.session.metadata = null;
        this.session.playbackState = 'none';
    }

    private configureActions(): void {
        if (!this.session) return;

        this.setActionHandler('play', () => this.callbacks.onPlay());
        this.setActionHandler('pause', () => this.callbacks.onPause());
        this.setActionHandler('previoustrack', () => this.callbacks.onPrevious());
        this.setActionHandler('nexttrack', () => this.callbacks.onNext());
        this.setActionHandler('seekbackward', (details) => {
            this.callbacks.onSeek(-(details.seekOffset ?? DEFAULT_SEEK_SECONDS));
        });
        this.setActionHandler('seekforward', (details) => {
            this.callbacks.onSeek(details.seekOffset ?? DEFAULT_SEEK_SECONDS);
        });
        this.setActionHandler('seekto', (details) => {
            if (details.seekTime !== undefined) this.callbacks.onSeek(details.seekTime);
        });
    }

    private setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler): void {
        if (!this.session) return;
        try {
            this.session.setActionHandler(action, handler);
        } catch (err) {
            // Browsers may expose the API but not every action.
            if (err instanceof DOMException && err.name === 'NotSupportedError') return;
            throw err;
        }
    }
}

function currentMediaSession(): MediaSession | null {
    return 'mediaSession' in navigator ? navigator.mediaSession : null;
}
