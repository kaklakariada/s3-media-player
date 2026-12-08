import { AuthService, SessionExpiredError } from './auth';
import { basename, parentPrefix, S3Browser, S3Item } from './s3';
import { AudioPlayer } from './player';
import config from './config';

interface BrowserState {
    prefix: string;
    items: S3Item[];
    loading: boolean;
    /** Why the folder could not be listed. */
    error: string | null;
}

type View = 'loading' | 'login' | 'newPassword' | 'browser';

interface PersistedPlayerState {
    volume: number;
    trackKey: string | null;
    currentTime: number;
    wasPlaying: boolean;
}

const PLAYER_STATE_KEY = 's3-media-player:state';

/**
 * Top-level UI controller. Uses direct DOM manipulation — no framework.
 *
 * Layout (stable skeleton, never fully replaced):
 *   #app
 *     #main        ← login or new password form  OR  breadcrumb + file list
 *     #player-bar  ← always present, hidden until logged in
 */
export class App {
    private root!: HTMLElement;
    private mainEl!: HTMLElement;
    private playerBarEl!: HTMLElement;

    // Player bar child refs that need live updates
    private trackNameEl!: HTMLElement;
    private playPauseBtn!: HTMLButtonElement;
    private seekBar!: HTMLInputElement;
    private volumeBar!: HTMLInputElement;
    private timeEl!: HTMLElement;
    private restoreNoticeEl!: HTMLElement;
    private restoreNoticeTimer: number | null = null;

    private view: View = 'loading';
    private browserState: BrowserState = { prefix: '', items: [], loading: false, error: null };
    /** Shown on the login form, e.g. after the session expired. */
    private loginMessage = '';
    /**
     * The files of the folder where the current track was started. Next,
     * previous and auto-advance follow it, whichever folder is shown.
     */
    private queue: S3Item[] = [];
    /** Counts navigations and sign-outs, so that results of older ones are ignored. */
    private navigationId = 0;

    // True while the user holds the seek bar — prevents timeupdate from
    // clobbering their position
    private isSeeking = false;
    private lastStateSaveAt = 0;

    constructor(
        private readonly auth: AuthService,
        private readonly s3: S3Browser,
        private readonly player: AudioPlayer,
    ) {}

    mount(root: HTMLElement): void {
        this.root = root;

        this.mainEl = document.createElement('div');
        this.mainEl.id = 'main';
        this.root.appendChild(this.mainEl);

        this.playerBarEl = this.buildPlayerBar();
        this.root.appendChild(this.playerBarEl);

        this.applyPersistedVolume();

        // Wire player callbacks
        this.player.onStateChange = () => {
            this.updatePlayerBar();
            this.savePlayerState();
        };
        this.player.onTimeUpdate = () => {
            this.updateSeekBar();
            this.savePlayerStateThrottled();
        };
        this.player.onEnded = () => this.playNext();
        this.player.onError = (err) => {
            console.error('[App] Playback failed', err);
            this.showRestoreNotice(`Playback failed: ${errorMessage(err)}`);
        };

        void this.init();
    }

    // -------------------------------------------------------------------------
    // Boot
    // -------------------------------------------------------------------------

    private async init(): Promise<void> {
        // Show "Loading…" while the session is restored
        this.render();
        try {
            await this.auth.restoreSession();
            await this.navigate(this.startPrefix());
            await this.restorePlayerState();
            return;
        } catch {
            // no session, or expired / invalid → fall through to login
        }
        this.view = 'login';
        this.render();
    }

    // -------------------------------------------------------------------------
    // Render dispatch
    // -------------------------------------------------------------------------

    private render(): void {
        switch (this.view) {
            case 'loading':
                this.renderLoading();
                break;
            case 'login':
                this.renderLogin();
                break;
            case 'newPassword':
                this.renderNewPassword();
                break;
            case 'browser':
                this.renderBrowser();
                break;
        }
        this.playerBarEl.style.display = this.view === 'browser' ? 'flex' : 'none';
    }

    private renderLoading(): void {
        this.mainEl.replaceChildren(el('p', { class: 'status' }, ['Loading…']));
    }

    // -------------------------------------------------------------------------
    // Login view
    // -------------------------------------------------------------------------

    private renderLogin(): void {
        const form = el('form', { id: 'login-form', class: 'auth-form' });
        const userInput = el('input', { type: 'text', name: 'username', placeholder: 'Username', autocomplete: 'username', required: '' }) as HTMLInputElement;
        const passInput = el('input', { type: 'password', name: 'password', placeholder: 'Password', autocomplete: 'current-password', required: '' }) as HTMLInputElement;
        const submitBtn = el('button', { type: 'submit' }, ['Sign in']) as HTMLButtonElement;

        // Updated in place, so that a failed attempt keeps the username
        const errorEl = el('p', { class: 'error', role: 'alert' }, [this.loginMessage]);
        this.loginMessage = '';

        form.append(userInput, passInput, submitBtn, errorEl);

        const setBusy = (busy: boolean) => {
            submitBtn.disabled = busy;
            submitBtn.textContent = busy ? 'Signing in…' : 'Sign in';
        };

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            errorEl.textContent = '';
            setBusy(true);
            void this.auth
                .login(userInput.value, passInput.value)
                .then(async (result) => {
                    if (result.status === 'newPasswordRequired') {
                        this.view = 'newPassword';
                        this.render();
                        return;
                    }
                    await this.enterBrowser();
                })
                .catch((err: unknown) => {
                    errorEl.textContent = (err as Error).message ?? 'Login failed';
                    passInput.value = '';
                    setBusy(false);
                    passInput.focus();
                });
        });

        this.showAuthCard(form);
        userInput.focus();
    }

    private renderNewPassword(): void {
        const form = el('form', { id: 'new-password-form', class: 'auth-form' });
        const passInput = el('input', { type: 'password', name: 'new-password', placeholder: 'New password', 'aria-label': 'New password', autocomplete: 'new-password', required: '' });
        const confirmInput = el('input', { type: 'password', name: 'confirm-password', placeholder: 'Confirm new password', 'aria-label': 'Confirm new password', autocomplete: 'new-password', required: '' });
        const submitBtn = el('button', { type: 'submit' }, ['Set password']);
        const cancelBtn = el('button', { type: 'button', class: 'link-btn' }, ['Back to sign in']);
        // Updated in place, so that a failed attempt keeps the input
        const errorEl = el('p', { class: 'error', role: 'alert' });

        form.append(
            el('p', { class: 'hint' }, ['Please replace your temporary password.']),
            passInput, confirmInput, submitBtn, cancelBtn, errorEl,
        );

        const setBusy = (busy: boolean) => {
            submitBtn.disabled = busy;
            cancelBtn.disabled = busy;
            submitBtn.textContent = busy ? 'Setting password…' : 'Set password';
        };

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            if (passInput.value !== confirmInput.value) {
                errorEl.textContent = 'The passwords do not match.';
                return;
            }
            errorEl.textContent = '';
            setBusy(true);
            void this.auth
                .completeNewPassword(passInput.value)
                .then(() => this.enterBrowser())
                .catch((err: unknown) => {
                    errorEl.textContent = (err as Error).message ?? 'Setting the password failed';
                    setBusy(false);
                });
        });

        cancelBtn.addEventListener('click', () => {
            void this.auth.logout();
            this.view = 'login';
            this.render();
        });

        this.showAuthCard(form);
        passInput.focus();
    }

    private showAuthCard(form: HTMLFormElement): void {
        const card = el('div', { class: 'login-card' });
        card.appendChild(el('h1', {}, ['S3 Media Player']));
        card.appendChild(form);

        this.mainEl.replaceChildren(card);
    }

    // -------------------------------------------------------------------------
    // Browser view
    // -------------------------------------------------------------------------

    private renderBrowser(): void {
        const topBar = el('div', { class: 'top-bar' });
        topBar.appendChild(el('span', { class: 'app-title' }, ['S3 Media Player']));

        const signOutBtn = el('button', { class: 'sign-out-btn' }, ['Sign out']) as HTMLButtonElement;
        signOutBtn.addEventListener('click', () => this.signOut());
        topBar.appendChild(signOutBtn);

        const breadcrumb = this.buildBreadcrumb(this.browserState.prefix);

        let content: Node;
        if (this.browserState.loading) {
            content = el('p', { class: 'status' }, ['Loading…']);
        } else if (this.browserState.error) {
            content = this.buildListingError(this.browserState.prefix, this.browserState.error);
        } else {
            content = this.buildFileList(this.browserState.items);
        }

        this.mainEl.replaceChildren(topBar, breadcrumb, content);
    }

    private buildListingError(prefix: string, message: string): HTMLElement {
        const retryBtn = el('button', { type: 'button', class: 'retry-btn' }, ['Retry']);
        retryBtn.addEventListener('click', () => void this.navigate(prefix));
        return el('div', { class: 'listing-error', role: 'alert' }, [el('p', { class: 'error' }, [message]), retryBtn]);
    }

    private buildBreadcrumb(prefix: string): HTMLElement {
        const nav = el('nav', { class: 'breadcrumb' });
        const parts: { label: string; prefix: string }[] = [
            { label: config.mediaBucket, prefix: '' },
        ];

        if (prefix) {
            let acc = '';
            for (const segment of prefix.split('/').filter(Boolean)) {
                acc += segment + '/';
                parts.push({ label: segment, prefix: acc });
            }
        }

        parts.forEach((part, i) => {
            if (i > 0) nav.appendChild(el('span', { class: 'sep' }, [' / ']));

            const link = el('a', { href: '#', class: i === parts.length - 1 ? 'current' : '' }, [part.label]);
            link.addEventListener('click', (e) => {
                e.preventDefault();
                void this.navigate(part.prefix);
            });
            nav.appendChild(link);
        });

        return nav;
    }

    private buildFileList(items: S3Item[]): HTMLElement {
        const ul = el('ul', { class: 'file-list' });

        if (items.length === 0) {
            ul.appendChild(el('li', { class: 'empty' }, ['No items found.']));
            return ul;
        }

        ul.append(...items.map((item) => this.buildRow(item)));
        return ul;
    }

    private buildRow(item: S3Item): HTMLLIElement {
        const { icon, className } = rowAppearance(item);
        const li = el('li', { class: className, 'data-key': item.key });
        // A button makes the row reachable and usable by keyboard. Files that cannot be played are disabled.
        const button = el('button', { type: 'button', class: 'row-btn' }, [
            el('span', { class: 'icon', 'aria-hidden': 'true' }, [icon]),
            el('span', { class: 'name' }, [item.name]),
        ]);
        li.appendChild(button);
        markPlaying(li, this.player.currentTrackKey === item.key);

        if (item.isFolder) {
            button.addEventListener('click', () => void this.navigate(item.key));
        } else if (item.isAudio) {
            button.addEventListener('click', () => {
                // The queue is the folder that the track was picked from
                this.queue = this.audioFiles(this.browserState.items);
                void this.playItem(item);
            });
        } else {
            button.disabled = true;
        }

        return li;
    }

    // -------------------------------------------------------------------------
    // Player bar (built once, updated in-place)
    // -------------------------------------------------------------------------

    private buildPlayerBar(): HTMLElement {
        const bar = el('div', { id: 'player-bar' });
        bar.style.display = 'none';

        this.trackNameEl = el('span', { class: 'track-name' }, ['No track selected']);

        const prevBtn = el('button', { class: 'ctrl-btn', title: 'Previous', 'aria-label': 'Previous track' }, ['⏮']) as HTMLButtonElement;
        prevBtn.addEventListener('click', () => this.playPrev());

        this.playPauseBtn = el('button', { class: 'ctrl-btn play-pause', title: 'Play', 'aria-label': 'Play' }, ['▶']) as HTMLButtonElement;
        this.playPauseBtn.addEventListener('click', () => {
            if (this.player.isPlaying) this.player.pause();
            else {
                this.player.resume().catch((err: unknown) => {
                    console.error('[App] Resuming playback failed', err);
                    this.showRestoreNotice(`Cannot resume playback: ${errorMessage(err)}`);
                });
            }
        });

        const nextBtn = el('button', { class: 'ctrl-btn', title: 'Next', 'aria-label': 'Next track' }, ['⏭']) as HTMLButtonElement;
        nextBtn.addEventListener('click', () => this.playNext());

        this.seekBar = el('input', { type: 'range', class: 'seek-bar', min: '0', max: '100', value: '0', step: '0.1', title: 'Seek', 'aria-label': 'Seek' }) as HTMLInputElement;
        // While the pointer is down, time updates must not move the thumb. Clicking the
        // thumb without moving it fires no change event, so the pointer events end the
        // seeking. The position is applied before that, so that the thumb does not jump.
        let valueAtPointerDown = '';
        const endSeeking = (apply: boolean) => {
            if (!this.isSeeking) return;
            const moved = this.seekBar.value !== valueAtPointerDown;
            if (apply && moved) this.seekToBar();
            this.isSeeking = false;
            this.updateSeekBar();
        };
        this.seekBar.addEventListener('pointerdown', () => {
            valueAtPointerDown = this.seekBar.value;
            this.isSeeking = true;
        });
        this.seekBar.addEventListener('pointerup', () => endSeeking(true));
        this.seekBar.addEventListener('pointercancel', () => endSeeking(false));
        // Also keyboard input, which has no pointer events
        this.seekBar.addEventListener('change', () => {
            this.isSeeking = false;
            this.seekToBar();
        });

        this.volumeBar = el('input', {
            type: 'range',
            class: 'volume-bar',
            min: '0',
            max: '100',
            value: String(Math.round(this.player.volume * 100)),
            step: '1',
            title: 'Volume',
            'aria-label': 'Volume',
        }) as HTMLInputElement;
        this.volumeBar.addEventListener('input', () => {
            this.player.setVolume(Number.parseFloat(this.volumeBar.value) / 100);
            this.savePlayerState();
        });

        this.timeEl = el('span', { class: 'time' }, ['0:00 / 0:00']);
        this.restoreNoticeEl = el('span', { class: 'restore-notice', 'aria-live': 'polite' });

        bar.append(this.trackNameEl, prevBtn, this.playPauseBtn, nextBtn, this.seekBar, this.timeEl, this.volumeBar, this.restoreNoticeEl);
        return bar;
    }

    private showRestoreNotice(message: string): void {
        if (!this.restoreNoticeEl) return;

        this.restoreNoticeEl.textContent = message;
        this.restoreNoticeEl.classList.add('visible');

        if (this.restoreNoticeTimer !== null) {
            globalThis.clearTimeout(this.restoreNoticeTimer);
        }

        this.restoreNoticeTimer = globalThis.setTimeout(() => {
            this.restoreNoticeEl.classList.remove('visible');
            this.restoreNoticeTimer = null;
        }, 3500);
    }

    private updatePlayerBar(): void {
        const key = this.player.currentTrackKey;
        this.trackNameEl.textContent = key ? (key.split('/').pop() ?? key) : 'No track selected';
        const playing = this.player.isPlaying;
        this.playPauseBtn.textContent = playing ? '⏸' : '▶';
        this.playPauseBtn.title = playing ? 'Pause' : 'Play';
        this.playPauseBtn.setAttribute('aria-label', this.playPauseBtn.title);

        // Move the highlight in the file list, without rebuilding it
        if (this.view === 'browser') {
            for (const row of this.mainEl.querySelectorAll<HTMLElement>('.file-list li[data-key]')) {
                markPlaying(row, row.dataset.key === key);
            }
        }
    }

    private seekToBar(): void {
        this.player.seekToPct(Number.parseFloat(this.seekBar.value) / 100);
    }

    private updateSeekBar(): void {
        if (this.isSeeking) return;

        const duration = this.player.duration;
        const current = this.player.currentTime;

        if (Number.isFinite(duration) && duration > 0) {
            this.seekBar.value = String((current / duration) * 100);
        }
        this.timeEl.textContent = `${fmtTime(current)} / ${fmtTime(duration)}`;
    }

    // -------------------------------------------------------------------------
    // Navigation & playback
    // -------------------------------------------------------------------------

    private async navigate(prefix: string): Promise<void> {
        const navigationId = ++this.navigationId;
        this.browserState = { prefix, items: [], loading: true, error: null };
        this.view = 'browser';
        this.render();

        try {
            const items = await this.s3.list(prefix);
            if (navigationId !== this.navigationId) return;
            this.browserState = { prefix, items, loading: false, error: null };
        } catch (err) {
            if (navigationId !== this.navigationId) return;
            console.error('[App] Failed to list objects', err);
            if (err instanceof SessionExpiredError) {
                this.expireSession();
                return;
            }
            // Network errors and the like can be retried
            const folder = prefix || config.mediaBucket;
            this.browserState = { prefix, items: [], loading: false, error: `Cannot list ${folder}: ${errorMessage(err)}` };
        }

        this.render();
    }

    /** Shows the bucket root after signing in. */
    private async enterBrowser(): Promise<void> {
        await this.navigate(this.startPrefix());
        await this.restorePlayerState();
    }

    /** The folder to show after signing in: the one of the saved track, or the root. */
    private startPrefix(): string {
        const trackKey = this.readPersistedState()?.trackKey;
        return trackKey ? parentPrefix(trackKey) : '';
    }

    /** The items that can be played, in the order of the listing. */
    private audioFiles(items: S3Item[]): S3Item[] {
        return items.filter((i) => i.isAudio);
    }

    private async playItem(item: S3Item): Promise<void> {
        try {
            await this.player.play(item.key);
        } catch (err) {
            console.error('[App] Playback failed', err);
            this.showRestoreNotice(`Cannot play ${item.name}: ${errorMessage(err)}`);
        }
    }

    private playPrev(): void {
        const adjacent = this.adjacentTrack(-1);
        if (adjacent) void this.playItem(adjacent);
    }

    private playNext(): void {
        const adjacent = this.adjacentTrack(+1);
        if (adjacent) void this.playItem(adjacent);
    }

    private adjacentTrack(delta: -1 | 1): S3Item | null {
        const key = this.player.currentTrackKey;
        if (!key) return null;
        const idx = this.queue.findIndex((i) => i.key === key);
        if (idx === -1) return null;
        return this.queue[idx + delta] ?? null;
    }

    /** Returns to the login form, but keeps the saved player state for the next sign-in. */
    private expireSession(): void {
        this.navigationId++;
        this.savePlayerState();
        this.player.stop();
        this.queue = [];
        this.loginMessage = 'Your session has expired. Please sign in again.';
        this.view = 'login';
        this.render();
    }

    /**
     * Signs out on purpose. The next user must not see the track of this one,
     * so only the volume stays. An expired session keeps the state, see
     * expireSession().
     */
    private signOut(): void {
        this.navigationId++;
        void this.auth.logout();
        this.player.stop();
        this.queue = [];
        this.writePersistedState({ volume: this.player.volume, trackKey: null, currentTime: 0, wasPlaying: false });
        this.view = 'login';
        this.render();
    }

    private applyPersistedVolume(): void {
        const state = this.readPersistedState();
        if (!state) return;
        this.player.setVolume(state.volume);
    }

    private savePlayerStateThrottled(): void {
        const now = Date.now();
        if (now - this.lastStateSaveAt < 1000) return;
        this.lastStateSaveAt = now;
        this.savePlayerState();
    }

    private savePlayerState(): void {
        const prev = this.readPersistedState();
        // While a track loads, its position is 0. Keep the previously saved one.
        const live = this.player.currentTrackKey !== null && !this.player.isLoading;

        const state: PersistedPlayerState = {
            volume: this.player.volume,
            trackKey: live ? this.player.currentTrackKey : (prev?.trackKey ?? null),
            currentTime: live ? this.player.currentTime : (prev?.currentTime ?? 0),
            wasPlaying: live ? this.player.isPlaying : (prev?.wasPlaying ?? false),
        };

        this.writePersistedState(state);
    }

    private async restorePlayerState(): Promise<void> {
        // Signed out while the folder was loading
        if (this.view !== 'browser') return;
        const state = this.readPersistedState();
        if (!state) return;

        this.player.setVolume(state.volume);
        if (this.volumeBar) {
            this.volumeBar.value = String(Math.round(state.volume * 100));
        }

        if (!state.trackKey) return;

        // The folder of the track is shown after signing in, see startPrefix()
        if (this.browserState.prefix === parentPrefix(state.trackKey)) {
            this.queue = this.audioFiles(this.browserState.items);
        }

        try {
            await this.player.restore(state.trackKey, state.currentTime, state.wasPlaying);
            this.updatePlayerBar();
            this.updateSeekBar();
            this.showRestoreNotice(`Restored at ${fmtTime(this.player.currentTime)}`);
        } catch (err) {
            // Browser autoplay policies may block resume without a user gesture.
            // In that case restore in paused state so user can continue with one click.
            if (state.wasPlaying) {
                try {
                    await this.player.restore(state.trackKey, state.currentTime, false);
                    this.updatePlayerBar();
                    this.updateSeekBar();
                    this.showRestoreNotice(`Restored at ${fmtTime(this.player.currentTime)} (tap play to continue)`);
                    return;
                } catch {
                    // Fall through to the original error log.
                }
            }

            console.error('[App] Failed to restore playback state', err);
            this.showRestoreNotice(`Cannot restore ${basename(state.trackKey)}: ${errorMessage(err)}`);
        }
    }

    private readPersistedState(): PersistedPlayerState | null {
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

    private writePersistedState(state: PersistedPlayerState): void {
        try {
            localStorage.setItem(PLAYER_STATE_KEY, JSON.stringify(state));
        } catch {
            // Ignore storage errors (private mode / quota / disabled storage)
        }
    }
}

// -------------------------------------------------------------------------
// Helpers
// -------------------------------------------------------------------------

/** Icon and CSS class of a row in the file list. */
function rowAppearance(item: S3Item): { icon: string; className: string } {
    if (item.isFolder) return { icon: '📁', className: 'folder' };
    if (item.isAudio) return { icon: '🎵', className: 'file' };
    return { icon: '📄', className: 'file other' };
}

/** Highlights the row of the current track, also for screen readers. */
function markPlaying(row: HTMLElement, playing: boolean): void {
    row.classList.toggle('playing', playing);
    if (playing) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
}

/** Creates a DOM element with optional attributes and text/node children. */
function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    attrs: Record<string, string> = {},
    children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, v);
    }
    for (const child of children) {
        node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
}

export function fmtTime(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);

    if (h > 0) {
        return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }

    return `${m}:${s.toString().padStart(2, '0')}`;
}

/** The message of a thrown value, for showing to the user. */
function errorMessage(err: unknown): string {
    return err instanceof Error && err.message ? err.message : String(err);
}
