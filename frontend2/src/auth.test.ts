import { CognitoUser, CognitoUserSession } from 'amazon-cognito-identity-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth';

type Callbacks = Parameters<CognitoUser['authenticateUser']>[1];

describe('AuthService login', () => {
    const session = {} as CognitoUserSession;

    afterEach(() => {
        vi.restoreAllMocks();
    });

    /** Answers the login request without contacting Cognito. */
    function onLogin(answer: (callbacks: Callbacks) => void): void {
        vi.spyOn(CognitoUser.prototype, 'authenticateUser').mockImplementation((_details, callbacks) => answer(callbacks));
    }

    function onNewPassword(answer: (callbacks: Callbacks) => void) {
        return vi
            .spyOn(CognitoUser.prototype, 'completeNewPasswordChallenge')
            .mockImplementation((_password, _attributes, callbacks) => answer(callbacks));
    }

    const requireNewPassword = (callbacks: Callbacks) =>
        callbacks.newPasswordRequired!({ email_verified: 'true' }, []);

    it('succeeds', async () => {
        onLogin((callbacks) => callbacks.onSuccess(session));

        await expect(new AuthService().login('user', 'password')).resolves.toEqual({ status: 'success' });
    });

    it('completes a new password without sending attributes back', async () => {
        onLogin(requireNewPassword);
        const complete = onNewPassword((callbacks) => callbacks.onSuccess(session));
        const auth = new AuthService();

        await expect(auth.login('user', 'temporary')).resolves.toEqual({ status: 'newPasswordRequired' });
        await auth.completeNewPassword('Secret!1');

        expect(complete).toHaveBeenCalledWith('Secret!1', {}, expect.anything());
    });

    it('allows another attempt after a rejected password', async () => {
        onLogin(requireNewPassword);
        const complete = onNewPassword((callbacks) => callbacks.onFailure(new Error('Too short')));
        const auth = new AuthService();
        await auth.login('user', 'temporary');

        await expect(auth.completeNewPassword('a')).rejects.toThrow('Too short');
        await expect(auth.completeNewPassword('b')).rejects.toThrow('Too short');

        expect(complete).toHaveBeenCalledTimes(2);
    });

    it('rejects a new password without a pending change', async () => {
        await expect(new AuthService().completeNewPassword('Secret!1')).rejects.toThrow('sign in again');
    });

    it('rejects required user attributes', async () => {
        onLogin((callbacks) => callbacks.newPasswordRequired!({}, ['name']));

        await expect(new AuthService().login('user', 'temporary')).rejects.toThrow('(name)');
    });

    it.each(['mfaRequired', 'totpRequired', 'mfaSetup', 'selectMFAType', 'customChallenge'] as const)(
        'rejects the unsupported challenge %s',
        async (challenge) => {
            onLogin((callbacks) => callbacks[challenge]!('CUSTOM_CHALLENGE', {}));

            await expect(new AuthService().login('user', 'password')).rejects.toThrow('does not support');
        },
    );
});
