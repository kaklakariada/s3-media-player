/** Runs the real Amplify library. Only the requests to Cognito are faked. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth';
import config from './config';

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
const invalidPassword: Reply = { status: 400, body: { __type: 'InvalidPasswordException', message: 'Too short' } };

describe('AuthService', () => {
    let replies: Reply[];
    let requests: { operation: string; body: Record<string, unknown> }[];

    beforeEach(() => {
        replies = [];
        requests = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
            const operation = new Headers(init?.headers).get('x-amz-target')!.split('.')[1]!;
            requests.push({ operation, body: JSON.parse(init!.body as string) });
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

        expect(requests[requests.length - 1]!).toMatchObject({ operation: 'RevokeToken', body: { Token: 'refresh' } });
        await expect(auth.restoreSession()).rejects.toThrow('Not logged in');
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

        expect(requests[requests.length - 1]!.body.ChallengeResponses).toEqual({ NEW_PASSWORD: 'Secret!1', USERNAME: 'user' });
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
});
