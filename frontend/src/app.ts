import { AuthService, SessionExpiredError } from './auth';
import { BrowserState, highlightPlayingRow, renderBrowser } from './browser-view';
import config from './config';
import { el, errorMessage, fmtTime } from './dom';
import { renderLogin, renderNewPassword } from './login-view';
import { AudioPlayer } from './player';
import { PlayerBar } from './player-bar';
import { readPlayerState, savePlayerState, writePlayerState } from './player-state';
import { basename, parentPrefix, S3Browser, S3Item } from './s3';
import { applyTheme, setTheme, storedTheme, Theme } from './theme';

type View = 'loading' | 'restoreError' | 'login' | 'newPassword' | 'browser';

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
    private playerBar!: PlayerBar;
    private themeToggle!: HTMLButtonElement;

    private view: View = 'loading';
    private browserState: BrowserState = { prefix: '', items: [], loading: false, error: null };
    /** Shown on the login form, e.g. after the session expired. */
    private loginMessage = '';
    /** Why the stored session could not be checked, e.g. because the device is offline. */
    private restoreError = '';
    /**
     * The files of the folder where the current track was started. Next,
     * previous and auto-advance follow it, whichever folder is shown.
     */
    private queue: S3Item[] = [];
    /** Counts navigations and sign-outs, so that results of older ones are ignored. */
    private navigationId = 0;

    private lastStateSaveAt = 0;

    constructor(
        private readonly auth: AuthService,
        private readonly s3: S3Browser,
        private readonly player: AudioPlayer,
    ) {}

    mount(root: HTMLElement): void {
        this.root = root;

        this.themeToggle = el('button', {
            type: 'button',
            class: 'theme-toggle',
            'aria-label': 'Switch to dark theme',
        });
        this.themeToggle.addEventListener('click', () => {
            const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
            setTheme(next);
            this.updateThemeToggle(next);
        });
        this.root.appendChild(this.themeToggle);
        this.applyTheme(storedTheme());

        this.mainEl = document.createElement('div');
        this.mainEl.id = 'main';
        this.root.appendChild(this.mainEl);

        this.playerBar = new PlayerBar(this.player, {
            onPrevious: () => this.playPrev(),
            onNext: () => this.playNext(),
            onVolumeChange: () => savePlayerState(this.player),
        });
        this.root.appendChild(this.playerBar.element);

        this.applyPersistedVolume();

        // Wire player callbacks
        this.player.onStateChange = () => {
            this.updatePlayerBar();
            savePlayerState(this.player);
        };
        this.player.onTimeUpdate = () => {
            this.playerBar.updateSeekBar();
            this.savePlayerStateThrottled();
        };
        this.player.onEnded = () => this.playNext();
        this.player.onSessionExpired = () => this.expireSession();
        this.player.onPrevious = () => this.playPrev();
        this.player.onNext = () => this.playNext();
        this.player.onError = (err) => {
            console.error('[App] Playback failed', err);
            this.playerBar.showNotice(`Playback failed: ${errorMessage(err)}`);
        };

        void this.init();
    }

    private applyTheme(theme: Theme): void {
        applyTheme(theme);
        this.updateThemeToggle(theme);
    }

    private updateThemeToggle(theme: Theme): void {
        const dark = theme === 'dark';
        this.themeToggle.textContent = dark ? 'Light' : 'Dark';
        this.themeToggle.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
        this.themeToggle.setAttribute('aria-pressed', dark ? 'true' : 'false');
    }

    // -------------------------------------------------------------------------
    // Boot
    // -------------------------------------------------------------------------

    private async init(): Promise<void> {
        // Show "Loading…" while the session is restored
        this.show('loading');
        try {
            await this.auth.restoreSession();
        } catch (err) {
            if (err instanceof SessionExpiredError) {
                // No session, or it can no longer be refreshed
                this.show('login');
                return;
            }
            // The session may still be valid, e.g. when offline. Signing in again would not help.
            console.error('[App] Cannot restore the session', err);
            this.restoreError = `Cannot check your session: ${errorMessage(err)}`;
            this.show('restoreError');
            return;
        }
        await this.navigate(this.startPrefix());
        await this.restorePlayerState();
    }

    // -------------------------------------------------------------------------
    // Render dispatch
    // -------------------------------------------------------------------------

    private render(): void {
        switch (this.view) {
            case 'loading':
                this.mainEl.replaceChildren(el('p', { class: 'status' }, ['Loading…']));
                break;
            case 'restoreError': {
                const retryBtn = el('button', { type: 'button', class: 'retry-btn' }, ['Retry']);
                retryBtn.addEventListener('click', () => void this.init());
                const signInBtn = el('button', { type: 'button', class: 'link-btn' }, ['Sign in again']);
                signInBtn.addEventListener('click', () => this.show('login'));
                this.mainEl.replaceChildren(el('div', { class: 'listing-error', role: 'alert' }, [
                    el('p', { class: 'error' }, [this.restoreError]), retryBtn, signInBtn,
                ]));
                break;
            }
            case 'login':
                renderLogin(this.mainEl, this.auth, {
                    message: this.loginMessage,
                    onSignedIn: () => this.enterBrowser(),
                    onNewPasswordRequired: () => this.show('newPassword'),
                });
                this.loginMessage = '';
                break;
            case 'newPassword':
                renderNewPassword(this.mainEl, this.auth, {
                    onSignedIn: () => this.enterBrowser(),
                    onCancel: () => {
                        this.logout();
                        this.show('login');
                    },
                });
                break;
            case 'browser':
                renderBrowser(this.mainEl, this.browserState, {
                    playingKey: this.player.currentTrackKey,
                    onNavigate: (prefix) => void this.navigate(prefix, { moveFocus: true }),
                    onPlay: (item) => {
                        // The queue is the folder that the track was picked from
                        this.queue = this.audioFiles(this.browserState.items);
                        void this.playItem(item);
                    },
                    onSignOut: () => this.signOut(),
                });
                break;
        }
        this.playerBar.element.style.display = this.view === 'browser' ? 'flex' : 'none';
    }

    private show(view: View): void {
        this.view = view;
        this.render();
    }

    private updatePlayerBar(): void {
        this.playerBar.update();
        if (this.view === 'browser') highlightPlayingRow(this.mainEl, this.player.currentTrackKey);
    }

    // -------------------------------------------------------------------------
    // Navigation & playback
    // -------------------------------------------------------------------------

    /**
     * Shows the folder `prefix`. With `moveFocus`, which is for navigation by
     * the user, the focus moves into the new folder. Replacing the list
     * would drop it to the page otherwise, and keyboard users would have to
     * tab through the whole page again.
     */
    private async navigate(prefix: string, { moveFocus = false } = {}): Promise<void> {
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
        if (moveFocus) this.focusContent();
    }

    /** Focuses the first thing to use in the folder: a file, the retry button, or else its name in the breadcrumb. */
    private focusContent(): void {
        const selectors = ['.file-list .row-btn:not(:disabled)', '.retry-btn', '.breadcrumb a.current'];
        for (const selector of selectors) {
            const target = this.mainEl.querySelector<HTMLElement>(selector);
            if (target) {
                target.focus();
                return;
            }
        }
    }

    /** Shows the bucket root after signing in. */
    private async enterBrowser(): Promise<void> {
        await this.navigate(this.startPrefix());
        await this.restorePlayerState();
    }

    /** The folder to show after signing in: the one of the saved track, or the root. */
    private startPrefix(): string {
        const trackKey = readPlayerState()?.trackKey;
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
            this.playerBar.showNotice(`Cannot play ${item.name}: ${errorMessage(err)}`);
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
        savePlayerState(this.player);
        this.player.stop();
        this.queue = [];
        this.loginMessage = 'Your session has expired. Please sign in again.';
        this.show('login');
    }

    /**
     * Signs out on purpose. The next user must not see the track of this one,
     * so only the volume stays. An expired session keeps the state, see
     * expireSession().
     */
    private signOut(): void {
        this.navigationId++;
        this.logout();
        this.player.stop();
        this.queue = [];
        writePlayerState({ volume: this.player.volume, trackKey: null, currentTime: 0, wasPlaying: false });
        this.show('login');
    }

    /** Signs out in the background. The login form is shown without waiting for it. */
    private logout(): void {
        this.auth.logout().catch((err: unknown) => console.error('[App] Sign-out failed', err));
    }

    private applyPersistedVolume(): void {
        const state = readPlayerState();
        if (!state) return;
        this.player.setVolume(state.volume);
    }

    private savePlayerStateThrottled(): void {
        const now = Date.now();
        if (now - this.lastStateSaveAt < 1000) return;
        this.lastStateSaveAt = now;
        savePlayerState(this.player);
    }

    /** Shows the restored track, with the position where it continues. */
    private showRestored(note = ''): void {
        this.updatePlayerBar();
        this.playerBar.updateSeekBar();
        this.playerBar.showNotice(`Restored at ${fmtTime(this.player.currentTime)}${note}`);
    }

    private async restorePlayerState(): Promise<void> {
        // Signed out while the folder was loading
        if (this.view !== 'browser') return;
        const state = readPlayerState();
        if (!state) return;

        this.player.setVolume(state.volume);
        this.playerBar.showVolume(state.volume);

        if (!state.trackKey) return;

        // The folder of the track is shown after signing in, see startPrefix()
        if (this.browserState.prefix === parentPrefix(state.trackKey)) {
            this.queue = this.audioFiles(this.browserState.items);
        }

        try {
            // Nothing to show if the user started another track in the meantime
            if (!(await this.player.restore(state.trackKey, state.currentTime, state.wasPlaying))) return;
            this.showRestored();
        } catch (err) {
            // Browser autoplay policies may block resume without a user gesture.
            // In that case restore in paused state so user can continue with one click.
            if (state.wasPlaying) {
                try {
                    if (!(await this.player.restore(state.trackKey, state.currentTime, false))) return;
                    this.showRestored(' (tap play to continue)');
                    return;
                } catch {
                    // Fall through to the original error log.
                }
            }

            console.error('[App] Failed to restore playback state', err);
            this.playerBar.showNotice(`Cannot restore ${basename(state.trackKey)}: ${errorMessage(err)}`);
        }
    }
}
