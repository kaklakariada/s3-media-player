import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, fmtTime } from './app';
import { AudioPlayer } from './player';
import { AUDIO_URL, FakeAuthService, FakeS3Browser } from './test/fakes';

describe('fmtTime', () => {
    it('formats invalid values as 0:00', () => {
        expect(fmtTime(Number.NaN)).toBe('0:00');
        expect(fmtTime(-1)).toBe('0:00');
    });

    it('formats values under one hour as m:ss', () => {
        expect(fmtTime(0)).toBe('0:00');
        expect(fmtTime(65)).toBe('1:05');
        expect(fmtTime(3599)).toBe('59:59');
    });

    it('formats values over one hour as h:mm:ss', () => {
        expect(fmtTime(3600)).toBe('1:00:00');
        expect(fmtTime(3665)).toBe('1:01:05');
        expect(fmtTime(7322)).toBe('2:02:02');
    });
});

describe('App', () => {
    afterEach(() => {
        document.body.replaceChildren();
        localStorage.clear();
        vi.restoreAllMocks();
    });

    function mountApp(auth: FakeAuthService, s3: FakeS3Browser): HTMLElement {
        const root = document.body.appendChild(document.createElement('div'));
        new App(auth.asAuthService(), s3.asS3Browser(), new AudioPlayer(s3.asS3Browser())).mount(root);
        return root;
    }

    it('shows the login form without a session', async () => {
        const root = mountApp(new FakeAuthService(), new FakeS3Browser());

        await expect.poll(() => root.querySelector('#login-form')).not.toBeNull();
    });

    it('shows a loading message while restoring the session', async () => {
        const auth = new FakeAuthService();
        let finish!: () => void;
        auth.restoreSession = () => new Promise<void>((resolve) => { finish = resolve; });
        const root = mountApp(auth, new FakeS3Browser());

        expect(root.querySelector('.status')?.textContent).toBe('Loading…');
        finish();
        await expect.poll(() => root.querySelector('.file-list')).not.toBeNull();
    });

    it('keeps the username and shows the error after a failed login', async () => {
        const auth = new FakeAuthService();
        auth.login = () => Promise.reject(new Error('Incorrect username or password.'));
        const root = mountApp(auth, new FakeS3Browser());
        await expect.poll(() => root.querySelector('#login-form')).not.toBeNull();
        const form = root.querySelector('#login-form') as HTMLFormElement;
        const user = form.querySelector('input[name=username]') as HTMLInputElement;
        user.value = 'alice';
        (form.querySelector('input[name=password]') as HTMLInputElement).value = 'wrong';

        form.requestSubmit();

        await expect.poll(() => form.querySelector('.error')?.textContent).toBe('Incorrect username or password.');
        expect(root.querySelector('#login-form')).toBe(form);
        expect(user.value).toBe('alice');
        expect((form.querySelector('button[type=submit]') as HTMLButtonElement).disabled).toBe(false);
    });

    it('lists the bucket root with a session', async () => {
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        const s3 = new FakeS3Browser();
        s3.folders.set('', [{ key: 'album/', name: 'album', isFolder: true }]);

        const root = mountApp(auth, s3);

        await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('album');
    });

    it('shows a message when a track cannot be played', async () => {
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        const s3 = new FakeS3Browser();
        s3.folders.set('', [{ key: 'broken.mp3', name: 'broken.mp3', isFolder: false }]);
        s3.presign = async () => `${AUDIO_URL}-missing.mp3`;
        const root = mountApp(auth, s3);
        await expect.poll(() => root.querySelector('.file-list .name')).not.toBeNull();

        (root.querySelector('.file-list .name') as HTMLElement).click();

        await expect.poll(() => root.querySelector('.visible')?.textContent).toMatch(/^Cannot play broken\.mp3: .+/);
    });

    it('keeps the saved position while the track is still loading', async () => {
        const stateKey = 's3-media-player:state';
        localStorage.setItem(stateKey, JSON.stringify({ volume: 1, trackKey: 'a.mp3', currentTime: 1.5, wasPlaying: false }));
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        const s3 = new FakeS3Browser();
        let release!: () => void;
        s3.presign = () => new Promise((resolve) => { release = () => resolve(AUDIO_URL); });
        const root = mountApp(auth, s3);
        await expect.poll(() => release).toBeDefined();

        // Any change of the player state saves it, here the volume
        const volume = root.querySelector('.volume-bar') as HTMLInputElement;
        volume.value = '50';
        volume.dispatchEvent(new Event('input'));

        const saved = JSON.parse(localStorage.getItem(stateKey)!);
        expect(saved).toMatchObject({ volume: 0.5, trackKey: 'a.mp3', currentTime: 1.5 });
        release();
    });

    it('shows a message when resuming playback is blocked', async () => {
        localStorage.setItem('s3-media-player:state', JSON.stringify({ volume: 1, trackKey: 'a.mp3', currentTime: 0.5, wasPlaying: false }));
        const auth = new FakeAuthService();
        auth.loggedIn = true;
        const root = mountApp(auth, new FakeS3Browser());
        await expect.poll(() => root.querySelector('.restore-notice')?.textContent).toMatch(/^Restored/);
        vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new DOMException('Blocked', 'NotAllowedError'));

        (root.querySelector('.play-pause') as HTMLButtonElement).click();

        await expect.poll(() => root.querySelector('.restore-notice')?.textContent).toBe('Cannot resume playback: Blocked');
    });

    describe('first login', () => {
        async function signInWithTemporaryPassword(auth: FakeAuthService): Promise<HTMLElement> {
            auth.needsNewPassword = true;
            const s3 = new FakeS3Browser();
            s3.folders.set('', [{ key: 'album/', name: 'album', isFolder: true }]);
            const root = mountApp(auth, s3);
            await expect.poll(() => root.querySelector('#login-form')).not.toBeNull();
            submit(root, { username: 'user', password: 'temporary' });
            await expect.poll(() => root.querySelector('#new-password-form')).not.toBeNull();
            return root;
        }

        function submit(root: HTMLElement, values: Record<string, string>): void {
            for (const [name, value] of Object.entries(values)) {
                root.querySelector<HTMLInputElement>(`input[name="${name}"]`)!.value = value;
            }
            root.querySelector('form')!.requestSubmit();
        }

        const errorText = (root: HTMLElement) => root.querySelector('.error')?.textContent;

        it('lists the bucket root after setting a new password', async () => {
            const root = await signInWithTemporaryPassword(new FakeAuthService());

            submit(root, { 'new-password': 'Secret!1', 'confirm-password': 'Secret!1' });

            await expect.poll(() => root.querySelector('.file-list .name')?.textContent).toBe('album');
        });

        it('rejects a confirmation that does not match', async () => {
            const auth = new FakeAuthService();
            const check = vi.spyOn(auth, 'checkPassword');
            const root = await signInWithTemporaryPassword(auth);

            submit(root, { 'new-password': 'Secret!1', 'confirm-password': 'Secret!2' });

            expect(errorText(root)).toBe('The passwords do not match.');
            expect(check).not.toHaveBeenCalled();
        });

        it('shows policy errors and allows another attempt', async () => {
            const auth = new FakeAuthService();
            auth.checkPassword = async (password) => {
                if (password.length < 6) throw new Error('Password does not conform to policy');
            };
            const root = await signInWithTemporaryPassword(auth);

            submit(root, { 'new-password': 'short', 'confirm-password': 'short' });
            await expect.poll(() => errorText(root)).toBe('Password does not conform to policy');
            expect(root.querySelector<HTMLInputElement>('input[name="new-password"]')!.value).toBe('short');

            submit(root, { 'new-password': 'Secret!1', 'confirm-password': 'Secret!1' });
            await expect.poll(() => root.querySelector('.file-list')).not.toBeNull();
        });

        it('can go back to the login form', async () => {
            const root = await signInWithTemporaryPassword(new FakeAuthService());

            root.querySelector<HTMLButtonElement>('.link-btn')!.click();

            expect(root.querySelector('#login-form')).not.toBeNull();
        });
    });
});
