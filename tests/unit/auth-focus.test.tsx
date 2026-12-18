// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ForgotPasswordForm, LoginForm, UpdatePasswordForm } from '@/app/(site)/(auth)/AuthForms';
import { UiProvider } from '@/lib/i18n/provider';

// A form the server refused (council r85-n0): the submit button is disabled while it waits, so the
// focus falls to <body> — after the answer it goes to the field the error is about (a password too
// short), or back to the button when the error is about no field; a keyboard or screen-reader user
// goes on from there, not from the top of the page. An error the page opens with takes nothing.

const updatePassword = vi.fn(async (_prev: unknown, _form: FormData) => null as unknown);
const signIn = vi.fn(async (_prev: unknown, _form: FormData) => null as unknown);
const requestPasswordReset = vi.fn(async (_prev: unknown, _form: FormData) => null as unknown);
vi.mock('@/app/(site)/(auth)/actions', () => ({
  signIn: (prev: unknown, form: FormData) => signIn(prev, form),
  signInWithGoogle: vi.fn(),
  signUp: vi.fn(),
  requestPasswordReset: (prev: unknown, form: FormData) => requestPasswordReset(prev, form),
  updatePassword: (prev: unknown, form: FormData) => updatePassword(prev, form),
  continueWithLink: vi.fn(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// a browser takes the focus from a button that turns disabled (jsdom leaves it there)
let blurDisabled: MutationObserver;
beforeEach(() => {
  updatePassword.mockClear();
  signIn.mockClear();
  requestPasswordReset.mockClear();
  blurDisabled = new MutationObserver((records) => {
    for (const r of records)
      if (r.target instanceof HTMLButtonElement && r.target.disabled && document.activeElement === r.target) {
        // (jsdom won't blur a disabled button: a stand-in takes the focus and leaves with it)
        const stand = document.body.appendChild(document.createElement('input'));
        stand.focus();
        stand.remove();
      }
  });
  blurDisabled.observe(document.body, { attributes: true, attributeFilter: ['disabled'], subtree: true });
});
afterEach(() => {
  blurDisabled.disconnect();
  cleanup();
});

const inHe = (node: ReactNode) => <UiProvider locale="he">{node}</UiProvider>;
/** The server's answer, a moment later (the button waits, disabled, meanwhile). */
const later = (answer: unknown) => () => new Promise((done) => setTimeout(() => done(answer), 20));

/** A click on the button, as a mouse does it: the button takes the focus, then the form is sent. */
async function pressSubmit(name: RegExp) {
  const button = screen.getByRole('button', { name });
  button.focus();
  await act(async () => {
    fireEvent.click(button);
  });
}

describe('the password change page', () => {
  it('a password too short: the field takes the focus, marked invalid', async () => {
    updatePassword.mockImplementationOnce(later({ error: 'weak_password' }));
    render(inHe(<UpdatePasswordForm />));
    const field = screen.getByLabelText(/סיסמה חדשה/) as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'short' } });
    await pressSubmit(/שמירת הסיסמה/);
    await waitFor(() => expect(updatePassword).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(field.getAttribute('aria-invalid')).toBe('true'));
    expect(document.activeElement).toBe(field);
  });

  it('an error about no field: the button gets its focus back', async () => {
    updatePassword.mockImplementationOnce(later({ error: 'session_missing' }));
    render(inHe(<UpdatePasswordForm />));
    fireEvent.change(screen.getByLabelText(/סיסמה חדשה/), { target: { value: 'a-good-password' } });
    const button = screen.getByRole('button', { name: /שמירת הסיסמה/ });
    await pressSubmit(/שמירת הסיסמה/);
    await waitFor(() => expect(updatePassword).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.activeElement).toBe(button));
  });
});

describe('the other forms', () => {
  it('sign-in refused: the focus is back on the button, not on <body>', async () => {
    signIn.mockImplementationOnce(later({ error: 'invalid_credentials', email: 'dana@example.com' }));
    render(inHe(<LoginForm next="/app/invitations" />));
    fireEvent.change(screen.getByLabelText(/^אימייל/), { target: { value: 'dana@example.com' } });
    fireEvent.change(screen.getByLabelText(/^סיסמה/), { target: { value: 'wrong-password' } });
    const button = screen.getByRole('button', { name: /^כניסה/ });
    await pressSubmit(/^כניסה/);
    await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it('a link that expired, shown as the page opens, takes no focus', () => {
    render(inHe(<ForgotPasswordForm initialError="link_expired" />));
    expect(document.activeElement).toBe(document.body);
  });
});
