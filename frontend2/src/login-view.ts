/** The forms for signing in and for replacing a temporary password. */
import { AuthService } from './auth';
import { el } from './dom';

export interface LoginViewOptions {
    /** Shown on the form, e.g. after the session expired. */
    message: string;
    onSignedIn: () => Promise<void>;
    onNewPasswordRequired: () => void;
}

export interface NewPasswordViewOptions {
    onSignedIn: () => Promise<void>;
    onCancel: () => void;
}

export function renderLogin(container: HTMLElement, auth: AuthService, options: LoginViewOptions): void {
    const form = el('form', { id: 'login-form', class: 'auth-form' });
    // Cognito user names are case-sensitive, so phones must not capitalise or correct them
    const userInput = el('input', {
        type: 'text', name: 'username', placeholder: 'Username', autocomplete: 'username', required: '',
        autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false',
    });
    const passInput = el('input', { type: 'password', name: 'password', placeholder: 'Password', autocomplete: 'current-password', required: '' });
    const submitBtn = el('button', { type: 'submit' }, ['Sign in']);

    // Updated in place, so that a failed attempt keeps the username
    const errorEl = el('p', { class: 'error', role: 'alert' }, [options.message]);

    form.append(userInput, passInput, submitBtn, errorEl);

    const setBusy = (busy: boolean) => {
        submitBtn.disabled = busy;
        submitBtn.textContent = busy ? 'Signing in…' : 'Sign in';
    };

    form.addEventListener('submit', (e) => {
        e.preventDefault();
        errorEl.textContent = '';
        setBusy(true);
        void auth
            .login(userInput.value, passInput.value)
            .then(async (result) => {
                if (result.status === 'newPasswordRequired') {
                    options.onNewPasswordRequired();
                    return;
                }
                await options.onSignedIn();
            })
            .catch((err: unknown) => {
                errorEl.textContent = (err as Error).message ?? 'Login failed';
                passInput.value = '';
                setBusy(false);
                passInput.focus();
            });
    });

    showAuthCard(container, form);
    userInput.focus();
}

export function renderNewPassword(container: HTMLElement, auth: AuthService, options: NewPasswordViewOptions): void {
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
        void auth
            .completeNewPassword(passInput.value)
            .then(() => options.onSignedIn())
            .catch((err: unknown) => {
                errorEl.textContent = (err as Error).message ?? 'Setting the password failed';
                setBusy(false);
            });
    });

    cancelBtn.addEventListener('click', () => options.onCancel());

    showAuthCard(container, form);
    passInput.focus();
}

function showAuthCard(container: HTMLElement, form: HTMLFormElement): void {
    const card = el('div', { class: 'login-card' });
    card.appendChild(el('h1', {}, ['S3 Media Player']));
    card.appendChild(form);

    container.replaceChildren(card);
}
