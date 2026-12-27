/** Runs the real Amplify library. Only the requests to Cognito are faked. */
import { fetchAuthSession } from 'aws-amplify/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService, SessionExpiredError } from './auth';
import config from './config';
import { loggedLines } from './test/logs';

interface Reply {
    status?: number;
    body: object;
}

const base64Url = (value: object) => btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

function token(claims: object = {}): string {
    const now = Math.floor(Date.now() / 1000);
    const payload = { sub: 'id', username: 'user', origin_jti: 'jti', iat: now, exp: now + 3600, ...claims };
    return `${base64Url({ alg: 'none' })}.${base64Url(payload)}.c2ln`;
}

const passwordVerifier: Reply = {
    body: {
        ChallengeName: 'PASSWORD_VERIFIER',
        ChallengeParameters: { SALT: 'abcdef', SECRET_BLOCK: btoa('secret'), SRP_B: 'abcdef', USERNAME: 'user', USER_ID_FOR_SRP: 'user' },
    },
};
const challenge = (name: string, parameters: Record<string, string> = {}): Reply => ({
    body: { ChallengeName: name, Session: 'session', ChallengeParameters: parameters },
});
const newPasswordRequired = (requiredAttributes: string[] = []) => challenge('NEW_PASSWORD_REQUIRED', {
    userAttributes: JSON.stringify({ email_verified: 'true' }),
    requiredAttributes: JSON.stringify(requiredAttributes),
});
const signedIn = (): Reply => ({
    body: { AuthenticationResult: { AccessToken: token(), IdToken: token(), RefreshToken: 'refresh', ExpiresIn: 3600 } },
});
const identity: Reply = { body: { IdentityId: 'eu-west-1:identity' } };
/** AWS credentials from the Identity Pool, valid for `lifetimeMs`. */
const credentialsFor = (lifetimeMs: number, accessKeyId = 'key'): Reply => ({
    body: {
        IdentityId: 'eu-west-1:identity',
        Credentials: { AccessKeyId: accessKeyId, SecretKey: 'secret-key-value', SessionToken: 'session-token-value', Expiration: (Date.now() + lifetimeMs) / 1000 },
    },
});
const invalidPassword: Reply = { status: 400, body: { __type: 'InvalidPasswordException', message: 'Too short' } };

describe('AuthService', () => {
    let replies: Reply[];
    let revokeFails: boolean;
    /** While set, the answer to GetCredentialsForIdentity waits for it. */
    let credentialsGate: Promise<void> | null;
    let requests: { operation: string; body: Record<string, unknown> }[];

    beforeEach(() => {
        replies = [];
        revokeFails = false;
        credentialsGate = null;
        requests = [];
        // The Identity Pool client passes a Request, the Amplify client a URL and options
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            const request = new Request(input, init);
            const operation = request.headers.get('x-amz-target')!.split('.')[1];
            requests.push({ operation, body: JSON.parse(await request.text()) as Record<string, unknown> });
            if (operation === 'RevokeToken' && revokeFails) throw new TypeError('Failed to fetch');
            if (operation === 'GetCredentialsForIdentity') await credentialsGate;
            const reply: Reply = operation === 'RevokeToken' ? { body: {} } : replies.shift()!;
            return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
        });
    });

    afterEach(async () => {
        await new AuthService().logout();
        vi.restoreAllMocks();
        localStorage.clear();
        sessionStorage.clear();
    });

    it('signs in and restores the session', async () => {
        replies = [passwordVerifier, signedIn()];

        await expect(new AuthService().login('user', 'password')).resolves.toEqual({ status: 'success' });

        await expect(new AuthService().restoreSession()).resolves.toBeUndefined();
    });

    it('restores a session stored by amazon-cognito-identity-js', async () => {
        const prefix = `CognitoIdentityServiceProvider.${config.userPoolClientId}`;
        localStorage.setItem(`${prefix}.LastAuthUser`, 'user');
        localStorage.setItem(`${prefix}.user.idToken`, token());
        localStorage.setItem(`${prefix}.user.accessToken`, token());
        localStorage.setItem(`${prefix}.user.refreshToken`, 'refresh');
        localStorage.setItem(`${prefix}.user.clockDrift`, '0');

        await expect(new AuthService().restoreSession()).resolves.toBeUndefined();
    });

    it('has no session after signing out, and revokes the refresh token', async () => {
        replies = [passwordVerifier, signedIn()];
        const auth = new AuthService();
        await auth.login('user', 'password');

        await auth.logout();

        expect(requests[requests.length - 1]).toMatchObject({ operation: 'RevokeToken', body: { Token: 'refresh' } });
        await expect(auth.restoreSession()).rejects.toThrow('Not logged in');
    });

    it('has no session after signing out offline, although the refresh token could not be revoked', async () => {
        replies = [passwordVerifier, signedIn()];
        const auth = new AuthService();
        await auth.login('user', 'password');
        revokeFails = true;

        await auth.logout();

        expect(requests[requests.length - 1].operation).toBe('RevokeToken');
        await expect(auth.restoreSession()).rejects.toThrow('Not logged in');
        expect(localStorage).toHaveLength(0);
    });

    it('signs in after a sign-out failed', async () => {
        replies = [passwordVerifier, signedIn(), passwordVerifier, signedIn()];
        const auth = new AuthService();
        await auth.login('user', 'password');
        // Amplify removes the stored tokens while signing out
        vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => {
            throw new Error('Storage is broken');
        });

        await expect(auth.logout()).rejects.toThrow('Storage is broken');

        await expect(auth.login('user', 'password')).resolves.toEqual({ status: 'success' });
        await expect(auth.restoreSession()).resolves.toBeUndefined();
    });

    it('signs in while another session is stored', async () => {
        replies = [passwordVerifier, signedIn(), passwordVerifier, signedIn()];
        const auth = new AuthService();
        await auth.login('user', 'password');

        await expect(auth.login('user', 'password')).resolves.toEqual({ status: 'success' });
    });

    it('completes a new password after a rejected attempt, without sending attributes back', async () => {
        replies = [passwordVerifier, newPasswordRequired(), invalidPassword, signedIn()];
        const auth = new AuthService();
        await expect(auth.login('user', 'temporary')).resolves.toEqual({ status: 'newPasswordRequired' });

        await expect(auth.completeNewPassword('a')).rejects.toThrow('Too short');
        await auth.completeNewPassword('Secret!1');

        expect(requests[requests.length - 1].body.ChallengeResponses).toEqual({ NEW_PASSWORD: 'Secret!1', USERNAME: 'user' });
        await expect(auth.restoreSession()).resolves.toBeUndefined();
    });

    it('rejects a new password without a pending change', async () => {
        await expect(new AuthService().completeNewPassword('Secret!1')).rejects.toThrow('sign in again');
    });

    it('rejects required user attributes', async () => {
        replies = [passwordVerifier, newPasswordRequired(['userAttributes.name'])];

        await expect(new AuthService().login('user', 'temporary')).rejects.toThrow('name');
    });

    it('rejects unsupported challenges', async () => {
        replies = [passwordVerifier, challenge('SOFTWARE_TOKEN_MFA')];

        await expect(new AuthService().login('user', 'password')).rejects.toThrow('does not support');
    });

    it('reports a missing session as expired, for the credentials too', async () => {
        const auth = new AuthService();

        await expect(auth.restoreSession()).rejects.toBeInstanceOf(SessionExpiredError);
        await expect(auth.getCredentials()).rejects.toBeInstanceOf(SessionExpiredError);
    });

    describe('log messages', () => {
        it('logs signing in, restoring and signing out', async () => {
            replies = [passwordVerifier, signedIn()];
            const auth = new AuthService();

            await auth.login('user', 'password');
            await auth.restoreSession();
            await auth.logout();

            await expect.poll(() => loggedLines()).toEqual(expect.arrayContaining([
                '[Auth] Signed in', '[Auth] Restored the session', '[Auth] Signed out',
            ]));
        });

        it('logs when Amplify refreshes the tokens, and when that fails', async () => {
            replies = [passwordVerifier, signedIn()];
            const auth = new AuthService();
            await auth.login('user', 'password');

            replies.push({ body: { AuthenticationResult: { AccessToken: token(), IdToken: token(), ExpiresIn: 3600 } } });
            await fetchAuthSession({ forceRefresh: true });
            expect(loggedLines()).toContain('[Auth] Refreshed the Cognito tokens');

            replies.push({ status: 500, body: { __type: 'InternalErrorException', message: 'Cognito is down' } });
            await expect(fetchAuthSession({ forceRefresh: true })).rejects.toThrow();
            expect(loggedLines()).toContainEqual(expect.stringMatching(/^\[Auth\] Refreshing the Cognito tokens failed: .+/));
        });

        it('never logs tokens or credentials', async () => {
            const result = signedIn();
            const { IdToken, AccessToken } = (result.body as { AuthenticationResult: { IdToken: string; AccessToken: string } }).AuthenticationResult;
            replies = [passwordVerifier, result, identity, credentialsFor(60 * 60_000, 'access-key-id-value')];
            const auth = new AuthService();
            await auth.login('user', 'password');
            await auth.getCredentials();
            await auth.logout();

            const everything = loggedLines().join('\n');

            expect(everything).toContain('Fetched new AWS credentials');
            for (const secret of [IdToken, AccessToken, 'access-key-id-value', 'secret-key-value', 'session-token-value']) {
                expect(everything).not.toContain(secret);
            }
        });
    });

    describe('credentials', () => {
        const MINUTE = 60_000;
        const credentialRequests = () => requests.filter((r) => r.operation === 'GetCredentialsForIdentity').length;

        async function signIn(): Promise<AuthService> {
            replies.push(passwordVerifier, signedIn());
            const auth = new AuthService();
            await auth.login('user', 'password');
            return auth;
        }

        it('reuses credentials that are valid long enough', async () => {
            const auth = await signIn();
            replies.push(identity, credentialsFor(60 * MINUTE, 'first'));

            const first = await auth.getCredentials();
            const second = await auth.getCredentials(30 * MINUTE);

            expect(second.accessKeyId).toBe('first');
            expect(second).toBe(first);
            expect(credentialRequests()).toBe(1);
        });

        it('fetches new credentials when the cached ones expire too soon', async () => {
            const auth = await signIn();
            replies.push(identity, credentialsFor(10 * MINUTE, 'short'), credentialsFor(60 * MINUTE, 'long'));

            const short = await auth.getCredentials(5 * MINUTE);
            const long = await auth.getCredentials(15 * MINUTE);
            const again = await auth.getCredentials(15 * MINUTE);

            expect(short.accessKeyId).toBe('short');
            expect(long.accessKeyId).toBe('long');
            expect(again).toBe(long);
            expect(credentialRequests()).toBe(2);
        });

        it('logs why and until when new credentials were fetched', async () => {
            const auth = await signIn();
            replies.push(identity, credentialsFor(10 * MINUTE, 'short'), credentialsFor(60 * MINUTE, 'long'));

            await auth.getCredentials(5 * MINUTE);
            await auth.getCredentials(5 * MINUTE);
            await auth.getCredentials(15 * MINUTE);

            const lines = loggedLines().filter((line) => line.includes('AWS credentials'));
            expect(lines).toHaveLength(2);
            expect(lines[0]).toMatch(/^\[Auth\] Fetched new AWS credentials, valid until \d\d:\d\d:\d\d \(reason: none cached\)$/);
            expect(lines[1]).toMatch(/\(reason: the cached ones expire in \d+ min, less than the 15 min needed\)$/);
        });

        it('logs a failed fetch of credentials', async () => {
            const auth = await signIn();
            replies.push(identity, { status: 400, body: { __type: 'InternalErrorException', message: 'Try again' } });

            await expect(auth.getCredentials()).rejects.toThrow();

            expect(loggedLines()).toContainEqual(expect.stringMatching(/^\[Auth\] Fetching new AWS credentials failed: .*Try again/));
        });

        it('fetches credentials once for calls that overlap', async () => {
            const auth = await signIn();
            replies.push(identity, credentialsFor(60 * MINUTE, 'only'));

            const [first, second] = await Promise.all([auth.getCredentials(), auth.getCredentials(30 * MINUTE)]);

            expect(second).toBe(first);
            expect(first.accessKeyId).toBe('only');
            expect(credentialRequests()).toBe(1);
        });

        it('fetches again after a failed fetch', async () => {
            const auth = await signIn();
            replies.push(identity, { status: 400, body: { __type: 'InternalErrorException', message: 'Try again' } });
            await expect(auth.getCredentials()).rejects.toThrow();

            replies.push(credentialsFor(60 * MINUTE, 'retry'));
            const credentials = await auth.getCredentials();

            expect(credentials.accessKeyId).toBe('retry');
        });

        it('gives no credentials to a request that was made before signing out', async () => {
            const auth = await signIn();
            replies.push(identity, credentialsFor(60 * MINUTE, 'first'));

            const pending = auth.getCredentials();
            const signingOut = auth.logout();

            await expect(pending).rejects.toBeInstanceOf(SessionExpiredError);
            await signingOut;
            expect(credentialRequests()).toBe(0);
        });

        it('gives no credentials to a fetch that was running while signing out', async () => {
            const auth = await signIn();
            replies.push(identity, credentialsFor(60 * MINUTE, 'first'));
            let answer!: () => void;
            credentialsGate = new Promise((resolve) => { answer = resolve; });

            const pending = auth.getCredentials();
            await expect.poll(() => credentialRequests()).toBe(1);
            const signingOut = auth.logout();
            answer();

            await expect(pending).rejects.toBeInstanceOf(SessionExpiredError);
            await signingOut;
        });

        it('fetches new credentials after signing out and in', async () => {
            const auth = await signIn();
            replies.push(identity, credentialsFor(60 * MINUTE, 'first'));
            await auth.getCredentials();

            replies.push(passwordVerifier, signedIn(), identity, credentialsFor(60 * MINUTE, 'second'));
            await auth.login('user', 'password');
            const credentials = await auth.getCredentials();

            expect(credentials.accessKeyId).toBe('second');
        });
    });
});
