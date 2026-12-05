/** Fakes for the AWS facing services, so that tests need no AWS account. */
import type { AuthService, LoginResult } from '../auth';
import type { S3Browser, S3Item } from '../s3';
import silenceUrl from './silence.mp3?url';

/** Two seconds of silence, playable by a real audio element. */
export const AUDIO_URL: string = silenceUrl;

type PublicMembers<T> = Pick<T, keyof T>;

export class FakeS3Browser implements PublicMembers<S3Browser> {
    /** Listing result by prefix. */
    readonly folders = new Map<string, S3Item[]>();

    /** Replace to delay or fail presigning, or to return a different URL. */
    presign: (key: string) => Promise<string> = async () => AUDIO_URL;

    async list(prefix: string): Promise<S3Item[]> {
        return this.folders.get(prefix) ?? [];
    }

    presignUrl(key: string): Promise<string> {
        return this.presign(key);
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

    logout(): void {
        this.loggedIn = false;
    }

    isLoggedIn(): boolean {
        return this.loggedIn;
    }

    async restoreSession(): Promise<void> {
        if (!this.loggedIn) throw new Error('No stored user');
    }

    async getCredentials(): ReturnType<AuthService['getCredentials']> {
        return { accessKeyId: 'test', secretAccessKey: 'test', identityId: 'test' };
    }

    asAuthService(): AuthService {
        return this as unknown as AuthService;
    }
}
