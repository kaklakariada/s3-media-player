/** Fakes for the AWS facing services, so that tests need no AWS account. */
import { SessionExpiredError, type AuthService, type LoginResult } from '../auth';
import { basename, isAudioFile, type PresignedUrl, type S3Browser, type S3Item } from '../s3';
import silenceUrl from './silence.mp3?url';

/** Two seconds of silence, playable by a real audio element. */
export const AUDIO_URL: string = silenceUrl;

/** A folder entry of a listing, `key` ends with a slash. */
export const folderItem = (key: string): S3Item => ({ key, name: basename(key), isFolder: true, isAudio: false });

/** A file entry of a listing. */
export const fileItem = (key: string): S3Item => ({ key, name: basename(key), isFolder: false, isAudio: isAudioFile(key) });

type PublicMembers<T> = Pick<T, keyof T>;

export class FakeS3Browser implements PublicMembers<S3Browser> {
    /** Listing result by prefix. */
    readonly folders = new Map<string, S3Item[]>();

    /** Replace to delay or fail presigning, or to return a different URL. */
    presign: (key: string) => Promise<string> = async () => AUDIO_URL;

    /** Replace to delay or fail listings. By default it returns `folders`. */
    listing: (prefix: string) => Promise<S3Item[]> = async (prefix) => this.folders.get(prefix) ?? [];

    list(prefix: string): Promise<S3Item[]> {
        return this.listing(prefix);
    }

    /** Validity of the presigned URLs. */
    lifetimeMs = 3600_000;

    async presignUrl(key: string): Promise<PresignedUrl> {
        const url = await this.presign(key);
        return { url, expiresAt: Date.now() + this.lifetimeMs };
    }

    asS3Browser(): S3Browser {
        return this as unknown as S3Browser;
    }
}

export class FakeAuthService implements PublicMembers<AuthService> {
    loggedIn = false;

    /** Set to simulate a user with a temporary password. */
    needsNewPassword = false;

    /** Replace to reject the new password. */
    checkPassword: (password: string) => Promise<void> = async () => {};

    async login(): Promise<LoginResult> {
        if (this.needsNewPassword) return { status: 'newPasswordRequired' };
        this.loggedIn = true;
        return { status: 'success' };
    }

    async completeNewPassword(password: string): Promise<void> {
        await this.checkPassword(password);
        this.needsNewPassword = false;
        this.loggedIn = true;
    }

    async logout(): Promise<void> {
        this.loggedIn = false;
    }

    async restoreSession(): Promise<void> {
        if (!this.loggedIn) throw new SessionExpiredError();
    }

    async getCredentials(): ReturnType<AuthService['getCredentials']> {
        return { accessKeyId: 'test', secretAccessKey: 'test', identityId: 'test' };
    }

    asAuthService(): AuthService {
        return this as unknown as AuthService;
    }
}
