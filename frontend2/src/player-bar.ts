/** The controls of the player. Built once and updated in place. */
import { el, errorMessage, fmtTime } from './dom';
import { AudioPlayer } from './player';

export interface PlayerBarOptions {
    onPrevious: () => void;
    onNext: () => void;
    onVolumeChange: () => void;
}

export class PlayerBar {
    readonly element: HTMLElement;

    // Child elements that need live updates
    private readonly trackNameEl: HTMLElement;
    private readonly playPauseBtn: HTMLButtonElement;
    private readonly seekBar: HTMLInputElement;
    private readonly volumeBar: HTMLInputElement;
    private readonly timeEl: HTMLElement;
    private readonly noticeEl: HTMLElement;
    private noticeTimer: number | null = null;

    // True while the user holds the seek bar — prevents timeupdate from
    // clobbering their position
    private isSeeking = false;

    constructor(
        private readonly player: AudioPlayer,
        options: PlayerBarOptions,
    ) {
        this.element = el('div', { id: 'player-bar' });
        this.element.style.display = 'none';

        this.trackNameEl = el('span', { class: 'track-name' }, ['No track selected']);

        const prevBtn = el('button', { class: 'ctrl-btn', title: 'Previous', 'aria-label': 'Previous track' }, ['⏮']);
        prevBtn.addEventListener('click', () => options.onPrevious());

        this.playPauseBtn = el('button', { class: 'ctrl-btn play-pause', title: 'Play', 'aria-label': 'Play' }, ['▶']);
        this.playPauseBtn.addEventListener('click', () => this.togglePlayback());

        const nextBtn = el('button', { class: 'ctrl-btn', title: 'Next', 'aria-label': 'Next track' }, ['⏭']);
        nextBtn.addEventListener('click', () => options.onNext());

        this.seekBar = this.buildSeekBar();

        this.volumeBar = el('input', {
            type: 'range',
            class: 'volume-bar',
            min: '0',
            max: '100',
            value: String(Math.round(player.volume * 100)),
            step: '1',
            title: 'Volume',
            'aria-label': 'Volume',
        });
        this.volumeBar.addEventListener('input', () => {
            player.setVolume(Number.parseFloat(this.volumeBar.value) / 100);
            options.onVolumeChange();
        });

        this.timeEl = el('span', { class: 'time' }, ['0:00 / 0:00']);
        this.noticeEl = el('span', { class: 'restore-notice', 'aria-live': 'polite' });

        this.element.append(this.trackNameEl, prevBtn, this.playPauseBtn, nextBtn, this.seekBar, this.timeEl, this.volumeBar, this.noticeEl);
    }

    /** Shows the current track and whether it is playing. */
    update(): void {
        const key = this.player.currentTrackKey;
        this.trackNameEl.textContent = key ? (key.split('/').pop() ?? key) : 'No track selected';
        const playing = this.player.isPlaying;
        this.playPauseBtn.textContent = playing ? '⏸' : '▶';
        this.playPauseBtn.title = playing ? 'Pause' : 'Play';
        this.playPauseBtn.setAttribute('aria-label', this.playPauseBtn.title);
    }

    updateSeekBar(): void {
        if (this.isSeeking) return;

        const duration = this.player.duration;
        const current = this.player.currentTime;

        // Without a valid duration, e.g. while a new track loads, the old position would stay
        this.seekBar.value = Number.isFinite(duration) && duration > 0 ? String((current / duration) * 100) : '0';
        this.timeEl.textContent = `${fmtTime(current)} / ${fmtTime(duration)}`;
    }

    /** Moves the volume slider, for a volume that was not set with it. */
    showVolume(volume: number): void {
        this.volumeBar.value = String(Math.round(volume * 100));
    }

    /** Shows a message for a few seconds. */
    showNotice(message: string): void {
        this.noticeEl.textContent = message;
        this.noticeEl.classList.add('visible');

        if (this.noticeTimer !== null) {
            globalThis.clearTimeout(this.noticeTimer);
        }

        this.noticeTimer = globalThis.setTimeout(() => {
            this.noticeEl.classList.remove('visible');
            this.noticeTimer = null;
        }, 3500);
    }

    private togglePlayback(): void {
        if (this.player.isPlaying) {
            this.player.pause();
            return;
        }
        this.player.resume().catch((err: unknown) => {
            console.error('[App] Resuming playback failed', err);
            this.showNotice(`Cannot resume playback: ${errorMessage(err)}`);
        });
    }

    private buildSeekBar(): HTMLInputElement {
        const seekBar = el('input', { type: 'range', class: 'seek-bar', min: '0', max: '100', value: '0', step: '0.1', title: 'Seek', 'aria-label': 'Seek' });
        const seekToBar = () => this.player.seekToPct(Number.parseFloat(seekBar.value) / 100);

        // While the pointer is down, time updates must not move the thumb. Clicking the
        // thumb without moving it fires no change event, so the pointer events end the
        // seeking. The position is applied before that, so that the thumb does not jump.
        let valueAtPointerDown = '';
        const endSeeking = (apply: boolean) => {
            if (!this.isSeeking) return;
            const moved = seekBar.value !== valueAtPointerDown;
            if (apply && moved) seekToBar();
            this.isSeeking = false;
            this.updateSeekBar();
        };
        seekBar.addEventListener('pointerdown', () => {
            valueAtPointerDown = seekBar.value;
            this.isSeeking = true;
        });
        seekBar.addEventListener('pointerup', () => endSeeking(true));
        seekBar.addEventListener('pointercancel', () => endSeeking(false));
        // Also keyboard input, which has no pointer events
        seekBar.addEventListener('change', () => {
            this.isSeeking = false;
            seekToBar();
        });

        return seekBar;
    }
}
