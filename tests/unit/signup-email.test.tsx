// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginForm, SignupForm } from '@/app/(site)/(auth)/AuthForms';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// Signing up by email: a mail provider that looks mistyped is asked about before anything is sent, and
// "check your inbox" has a way on when the email doesn't come — again, or to another address.

const signUp = vi.fn(async (_prev: unknown, form: FormData) => ({
  sent: true,
  email: String(form.get('email')),
}));
const resendSignup = vi.fn(async (_prev: unknown, _form: FormData) => ({ sent: true }));
const signIn = vi.fn(async (_prev: unknown, form: FormData) => ({
  error: 'email_not_confirmed',
  email: String(form.get('email')),
}));
vi.mock('@/app/(site)/(auth)/actions', () => ({
  signIn: (prev: unknown, form: FormData) => signIn(prev, form),
  signUp: (prev: unknown, form: FormData) => signUp(prev, form),
  resendSignup: (prev: unknown, form: FormData) => resendSignup(prev, form),
  signInWithGoogle: vi.fn(),
  requestPasswordReset: vi.fn(),
  updatePassword: vi.fn(),
  continueWithLink: vi.fn(),
  confirmEmailLink: vi.fn(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const a = dictFor('he').auth;
const inHe = (node: ReactNode) => <UiProvider locale="he">{node}</UiProvider>;
const email = () => document.querySelector<HTMLInputElement>('input[name=email]:not([type=hidden])')!;
const button = (name: string) => screen.getByRole('button', { name });
function fill(address: string) {
  fireEvent.change(email(), { target: { value: address } });
  fireEvent.change(document.querySelector('input[name=password]')!, { target: { value: 'a-good-password' } });
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('signing up by email', () => {
  it('asks about a mistyped provider before sending, and fixes it in one press', async () => {
    render(inHe(<SignupForm next="/app/invitations" />));
    fill('dana@gamil.com');
    fireEvent.click(button(a.signup));
    expect((await screen.findByTestId('email-suggestion')).textContent).toContain('dana@gmail.com');
    expect(signUp).not.toHaveBeenCalled();
    fireEvent.click(button(a.useSuggested));
    expect(email().value).toBe('dana@gmail.com');
    fireEvent.click(button(a.signup));
    await screen.findByText(a.checkEmailTitle);
    expect(signUp.mock.calls[0]![1].get('email')).toBe('dana@gmail.com');
  });

  it('an address they say is right is sent as typed, and not asked about again', async () => {
    render(inHe(<SignupForm next="/app/invitations" />));
    fill('dana@gamil.com');
    fireEvent.blur(email());
    fireEvent.click(button(a.keepTyped));
    fireEvent.click(button(a.signup));
    await screen.findByText(a.checkEmailTitle);
    expect(signUp.mock.calls[0]![1].get('email')).toBe('dana@gamil.com');
  });

  it('"check your inbox": again after a minute, or back to fix the address', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(inHe(<SignupForm next="/app/invitations" />));
    fill('dana@example.com');
    fireEvent.click(button(a.signup));
    await screen.findByText(a.checkEmailTitle);
    const waiting = screen.getByRole('button', { name: /שניות/ }) as HTMLButtonElement;
    expect(waiting.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(61_000);
    fireEvent.click(await screen.findByRole('button', { name: a.resend }));
    await screen.findByText(a.resent);
    expect(resendSignup.mock.calls[0]![1].get('email')).toBe('dana@example.com');
    expect((screen.getByRole('button', { name: /שניות/ }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(button(a.changeEmail));
    await waitFor(() => expect(email().value).toBe('dana@example.com'));
  });

  it('signing in before confirming offers the email again', async () => {
    render(inHe(<LoginForm next="/app/invitations" />));
    fill('dana@example.com');
    fireEvent.click(button(a.login));
    fireEvent.click(await screen.findByRole('button', { name: a.resend }));
    await screen.findByText(a.resent);
  });
});
