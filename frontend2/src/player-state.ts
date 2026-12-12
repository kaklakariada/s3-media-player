/** The player state that survives a reload, kept in localStorage. */
import { AudioPlayer } from './player';

export interface PersistedPlayerState {
    volume: number;
    trackKey: string | null;
    currentTime: number;
    wasPlaying: boolean;
}

const PLAYER_STATE_KEY = 's3-media-player:state';

/** The saved state, or null if there is none or it cannot be read. */
export function readPlayerState(): PersistedPlayerState | null {
    try {
        const raw = localStorage.getItem(PLAYER_STATE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<PersistedPlayerState>;

        const volume = typeof parsed.volume === 'number' ? parsed.volume : 1;
        const currentTime = typeof parsed.currentTime === 'number' ? Math.max(0, parsed.currentTime) : 0;
        const wasPlaying = parsed.wasPlaying === true;
        const trackKey = typeof parsed.trackKey === 'string' ? parsed.trackKey : null;

        return {
            volume: Math.min(1, Math.max(0, volume)),
            currentTime,
            wasPlaying,
            trackKey,
        };
    } catch {
        return null;
    }
}

export function writePlayerState(state: PersistedPlayerState): void {
    try {
        localStorage.setItem(PLAYER_STATE_KEY, JSON.stringify(state));
    } catch {
        // Ignore storage errors (private mode / quota / disabled storage)
    }
}

/** Saves the current state of the player. */
export function savePlayerState(player: AudioPlayer): void {
    const prev = readPlayerState();
    // While a track loads, its position is 0. Keep the previously saved one.
    const live = player.currentTrackKey !== null && !player.isLoading;

    writePlayerState({
        volume: player.volume,
        trackKey: live ? player.currentTrackKey : (prev?.trackKey ?? null),
        currentTime: live ? player.currentTime : (prev?.currentTime ?? 0),
        wasPlaying: live ? player.isPlaying : (prev?.wasPlaying ?? false),
    });
}
