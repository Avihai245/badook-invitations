'use client';

import { CircleCheck } from 'lucide-react';
import Link from 'next/link';
import {
  Fragment,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { useFormStatus } from 'react-dom';
import { marketing } from '@/features/marketing/events';
import { Button } from '@/components/app/Button';
import { Field } from '@/components/app/Field';
import { Input } from '@/components/app/Input';
import { suggestEmail } from '@/lib/email-typo';
import type { AppDict } from '@/lib/i18n/app';
import { useUi } from '@/lib/i18n/client';
import type { EmailLinkType } from '@/lib/supabase/auth-paths';
import {
  confirmEmailLink,
  continueWithLink,
  requestPasswordReset,
  resendSignup,
  signIn,
  signInWithGoogle,
  signUp,
  updatePassword,
  type AuthErrorKey,
  type AuthState,
} from './actions';

export type AuthNoticeKey = keyof AppDict['accountPage']['auth']['notices'];

/** Google's "G" (its sign-in branding asks for the standard mark on a light button). */
function GoogleMark() {
  return (
    <svg aria-hidden viewBox="0 0 48 48" width="18" height="18">
      <path
        fill="#FFC107"
        d="M43.6 20.1H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"
      />
      <path
        fill="#FF3D00"
        d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2A11.9 11.9 0 0 1 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.1H42V20H24v8h11.3a12 12 0 0 1-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"
      />
    </svg>
  );
}

function GoogleSubmit() {
  const { t } = useUi();
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="secondary" size="lg" fullWidth loading={pending} icon={<GoogleMark />}>
      {t.auth.google}
    </Button>
  );
}

/** A form's submit button that shows it is working (forms posting to a server action). */
function PendingSubmit({ children }: { children: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="lg" fullWidth loading={pending}>
      {children}
    </Button>
  );
}

/** "Continue with Google", then a divider before the email form. */
function GoogleSignIn({ next }: { next: string }) {
  const { t } = useUi();
  return (
    <>
      <form action={signInWithGoogle}>
        <input type="hidden" name="next" value={next} />
        <GoogleSubmit />
      </form>
      <div className="my-5 flex items-center gap-3 text-[12.5px] text-muted" aria-hidden>
        <span className="h-px flex-1 bg-line" />
        {t.auth.orEmail}
        <span className="h-px flex-1 bg-line" />
      </div>
    </>
  );
}

function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="w-full max-w-[420px] rounded-[20px] border border-line/80 bg-surface/95 p-7 shadow-[0_24px_48px_-24px_rgba(60,35,15,0.25)] backdrop-blur sm:p-9">
      <h1 className="font-display text-[30px] leading-tight font-bold tracking-[-0.01em]">{title}</h1>
      <p className="mt-2 mb-7 text-[15px] text-pretty text-muted">{subtitle}</p>
      {children}
    </div>
  );
}

function useAuthError(error?: AuthErrorKey): string | null {
  const { t } = useUi();
  return !error
    ? null
    : error in t.auth.errors
      ? t.auth.errors[error as keyof typeof t.auth.errors]
      : t.accountPage.auth.errors[error as keyof typeof t.accountPage.auth.errors];
}

/** The errors that belong to one field: shown on it (red, aria-invalid), not under the form. */
const FIELD_ERRORS: Partial<Record<AuthErrorKey, 'email' | 'password'>> = {
  invalid_email: 'email',
  weak_password: 'password',
};

/** A field's own error, for its `<Field error>`. */
function useFieldError(error: AuthErrorKey | undefined, field: 'email' | 'password') {
  const message = useAuthError(error);
  return error && FIELD_ERRORS[error] === field ? message : null;
}

/**
 * A submit the server answered with an error: the focus goes to the field the error is about (red,
 * aria-invalid) — the button was disabled while it waited and the focus fell to <body> on the way, so
 * a keyboard or screen-reader user would start again from the top of the page. An error about no
 * field gives the button its focus back (when nothing else took it). Not for an error the page opened
 * with (a link that expired): that one takes nothing.
 */
function useFocusAfterAnswer(
  state: AuthState,
  field: RefObject<HTMLElement | null> | null,
  submit: RefObject<HTMLElement | null>,
) {
  const initial = useRef(state);
  useEffect(() => {
    if (!state?.error || state === initial.current) return;
    if (field?.current) return field.current.focus();
    const active = document.activeElement;
    if (!active || active === document.body) submit.current?.focus();
  }, [state, field, submit]);
}

/** The form's error line; a field's own error is shown on the field and only announced here. */
function FormError({ error }: { error?: AuthErrorKey }) {
  const message = useAuthError(error);
  const onField = !!error && !!FIELD_ERRORS[error];
  return (
    <p role="alert" aria-live="polite" className={onField ? 'sr-only' : 'min-h-5 text-[13px] text-danger'}>
      {message}
    </p>
  );
}

/** Good news on arrival (the email is confirmed, the account was deleted). */
function Notice({ notice }: { notice: AuthNoticeKey }) {
  const { t } = useUi();
  const a = t.accountPage.auth;
  return (
    <p
      role="status"
      data-testid="auth-notice"
      className="mb-5 flex items-start gap-2 rounded-card border border-success-line bg-success-bg px-3.5 py-3 text-[13.5px] text-success"
    >
      <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>
        {a.notices[notice]}
        {notice === 'deleted_charge' ? (
          <>
            {' '}
            <Link href="/contact?topic=billing" className="font-semibold underline underline-offset-2">
              {a.contact}
            </Link>
          </>
        ) : null}
      </span>
    </p>
  );
}

/** A sentence with links in place of its {placeholders}. */
function Linked({ text, links }: { text: string; links: Record<string, ReactNode> }) {
  return (
    <>
      {text.split(/(\{\w+\})/).map((part, i) => (
        <Fragment key={i}>{(/^\{\w+\}$/.test(part) && links[part.slice(1, -1)]) || part}</Fragment>
      ))}
    </>
  );
}

/** "By signing up you agree to the Terms and the Privacy Policy", under the sign-up button. */
function TermsLine() {
  const { t } = useUi();
  const a = t.accountPage.auth;
  const link = (href: string, label: string) => (
    <Link href={href} className="font-medium text-ink underline underline-offset-2">
      {label}
    </Link>
  );
  return (
    <p className="text-center text-[12.5px] text-pretty text-muted" data-testid="signup-terms">
      <Linked
        text={a.terms}
        links={{ terms: link('/terms', a.termsLink), privacy: link('/privacy', a.privacyLink) }}
      />
    </p>
  );
}

/**
 * Version 2 of the legal documents: an unticked box the visitor must tick to sign up, with the
 * documents one click away (they open in a new tab, so what was typed stays). The error belongs to the
 * box (described by it, announced, and the box takes the focus).
 */
function AcceptTerms({
  error,
  inputRef,
  onChange,
}: {
  error: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useUi();
  const a = t.accountPage.auth;
  const errorId = useId();
  const link = (href: string, label: string) => (
    <Link
      href={href}
      target="_blank"
      rel="noopener"
      className="font-medium text-ink underline underline-offset-2"
    >
      {label}
      <span className="sr-only"> {a.newTab}</span>
    </Link>
  );
  return (
    <div data-testid="signup-accept">
      <label className="flex items-start gap-2.5 text-[13.5px] text-pretty">
        <input
          ref={inputRef}
          type="checkbox"
          name="accept"
          value="yes"
          required
          aria-required="true"
          aria-invalid={error || undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-0.5 size-5 shrink-0 accent-ink"
        />
        <span className="min-w-0">
          <Linked
            text={a.accept}
            links={{
              terms: link('/terms', a.acceptTerms),
              privacy: link('/privacy', a.acceptPrivacy),
            }}
          />
        </span>
      </label>
      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 text-[13px] text-danger">
          {t.accountPage.auth.errors.terms_required}
        </p>
      ) : null}
    </div>
  );
}

/** Supabase sends one email a minute to an address: the button waits it out instead of failing. */
const RESEND_SECONDS = 60;

/** "Send the email again" after signing up. `waiting`: one has just gone out. */
function ResendEmail({ email, next, waiting }: { email: string; next: string; waiting: boolean }) {
  const { t, fmt } = useUi();
  const [state, action, pending] = useActionState<AuthState, FormData>(resendSignup, null);
  const [left, setLeft] = useState(waiting ? RESEND_SECONDS : 0);
  // another one went out: wait again
  const [seen, setSeen] = useState<AuthState>(null);
  if (state !== seen) {
    setSeen(state);
    if (state?.sent) setLeft(RESEND_SECONDS);
  }
  const counting = left > 0;
  useEffect(() => {
    if (!counting) return;
    const timer = window.setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [counting, seen]);
  const error = useAuthError(state?.error);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="email" value={email} data-clarity-mask="true" />
      <input type="hidden" name="next" value={next} />
      <Button type="submit" size="lg" fullWidth loading={pending} disabled={counting}>
        {counting ? fmt(t.auth.resendIn, { n: left }) : t.auth.resend}
      </Button>
      <p role="status" className="text-center text-[13px] text-muted empty:hidden">
        {error ?? (state?.sent ? t.auth.resent : null)}
      </p>
    </form>
  );
}

/** "Did you mean …@gmail.com?" under the address, for a mail provider that looks mistyped. */
function EmailSuggestion({
  email,
  onUse,
  onKeep,
  buttonRef,
}: {
  email: string;
  onUse: () => void;
  onKeep: () => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useUi();
  const [before, after] = t.auth.didYouMean.split('{email}');
  return (
    <div
      role="alert"
      data-testid="email-suggestion"
      className="-mt-2 rounded-card border border-brand-line bg-brand-soft/60 px-3.5 py-3 text-[14px]"
    >
      <p data-clarity-mask="true">
        {before}
        <bdi dir="ltr" className="font-semibold break-all">
          {email}
        </bdi>
        {after}
      </p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button ref={buttonRef} type="button" size="sm" onClick={onUse}>
          {t.auth.useSuggested}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onKeep}>
          {t.auth.keepTyped}
        </Button>
      </div>
    </div>
  );
}

export function LoginForm({
  next,
  initialError,
  notice,
  google = false,
}: {
  next: string;
  initialError?: AuthErrorKey;
  notice?: AuthNoticeKey;
  google?: boolean;
}) {
  const { t } = useUi();
  const [state, action, pending] = useActionState<AuthState, FormData>(
    signIn,
    initialError ? { error: initialError } : null,
  );
  const submit = useRef<HTMLButtonElement>(null);
  useFocusAfterAnswer(state, null, submit);
  return (
    <AuthCard title={t.auth.loginTitle} subtitle={t.auth.loginSubtitle}>
      {notice ? <Notice notice={notice} /> : null}
      {google ? <GoogleSignIn next={next} /> : null}
      <form action={action} className="flex flex-col gap-4" noValidate>
        <input type="hidden" name="next" value={next} />
        <Field label={t.auth.email} required>
          <Input
            name="email"
            type="email"
            dir="ltr"
            autoComplete="email"
            inputMode="email"
            defaultValue={state?.email}
            required
          />
        </Field>
        <Field
          label={t.auth.password}
          required
          labelAside={
            <Link href="/auth/forgot" className="text-[12px] text-muted underline-offset-2 hover:underline">
              {t.auth.forgot}
            </Link>
          }
        >
          <Input name="password" type="password" dir="ltr" autoComplete="current-password" required />
        </Field>
        <FormError error={state?.error} />
        <Button ref={submit} type="submit" size="lg" fullWidth loading={pending}>
          {t.auth.login}
        </Button>
      </form>
      {/* signed up, and the email never came: another one, from here */}
      {state?.error === 'email_not_confirmed' && state.email ? (
        <div className="mt-3">
          <ResendEmail key={state.email} email={state.email} next={next} waiting={false} />
        </div>
      ) : null}
      <p className="mt-6 text-center text-[13px] text-muted">
        {t.auth.noAccount}{' '}
        <Link
          href={next === '/app/invitations' ? '/signup' : `/signup?next=${encodeURIComponent(next)}`}
          className="font-semibold text-ink underline-offset-2 hover:underline"
        >
          {t.auth.toSignup}
        </Link>
      </p>
    </AuthCard>
  );
}

export function SignupForm({
  next,
  google = false,
  legal = false,
}: {
  next: string;
  google?: boolean;
  /** version 2 of the legal documents is in force: the terms are accepted with a box, not assumed */
  legal?: boolean;
}) {
  const { t, fmt } = useUi();
  const [state, action, pending] = useActionState<AuthState, FormData>(signUp, null);
  const emailError = useFieldError(state?.error, 'email');
  const passwordError = useFieldError(state?.error, 'password');
  const acceptRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  // the box left unticked: caught before sending (what was typed stays), or answered by the server
  const [unticked, setUnticked] = useState(false);
  // the server's answer the visitor has since dealt with by ticking the box
  const [dealtWith, setDealtWith] = useState<AuthState>(null);
  const termsError = legal && (unticked || (state?.error === 'terms_required' && dealtWith !== state));
  useEffect(() => {
    if (legal && state?.error === 'terms_required') acceptRef.current?.focus();
  }, [legal, state]);
  useFocusAfterAnswer(state, emailError ? emailRef : passwordError ? passwordRef : null, submit);
  const sent = state?.sent === true;
  useEffect(() => {
    if (sent) marketing('inv_sign_up', { method: 'email' });
  }, [sent]);
  const toLogin = next === '/app/invitations' ? '/login' : `/login?next=${encodeURIComponent(next)}`;
  // "wrong address? fix it": back to the form, with what was typed
  const [fixing, setFixing] = useState<AuthState>(null);
  // the likely address, offered as the visitor leaves the field or presses the button; one they said is
  // right isn't asked about again
  const [suggested, setSuggested] = useState<string | null>(null);
  const suggestion = useRef<HTMLButtonElement>(null);
  const kept = useRef<string | null>(null);
  const check = (typed: string) => {
    const better = kept.current === typed.trim() ? null : suggestEmail(typed);
    setSuggested(better);
    return better;
  };
  if (state?.sent && fixing !== state) {
    return (
      <AuthCard
        title={t.auth.checkEmailTitle}
        subtitle={
          <span data-clarity-mask="true">{fmt(t.auth.checkEmail, { email: state.email ?? '' })}</span>
        }
      >
        <div className="flex flex-col gap-3">
          <ResendEmail key={state.email} email={state.email ?? ''} next={next} waiting />
          <Button
            variant="secondary"
            fullWidth
            onClick={() => {
              setFixing(state);
              setSuggested(null);
            }}
          >
            {t.auth.changeEmail}
          </Button>
          <Link
            href={toLogin}
            className="text-center text-[13px] text-muted underline-offset-2 hover:underline"
          >
            {t.auth.toLogin}
          </Link>
        </div>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={t.auth.signupTitle} subtitle={t.auth.signupSubtitle}>
      {google ? <GoogleSignIn next={next} /> : null}
      <form
        action={action}
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          if (check(emailRef.current?.value ?? '')) {
            e.preventDefault();
            window.setTimeout(() => suggestion.current?.focus(), 0);
            return;
          }
          if (!legal || acceptRef.current?.checked) return;
          e.preventDefault();
          setUnticked(true);
          acceptRef.current?.focus();
        }}
      >
        <input type="hidden" name="next" value={next} />
        <Field label={t.auth.name}>
          <Input name="name" autoComplete="name" maxLength={80} defaultValue={state?.name} />
        </Field>
        <Field label={t.auth.email} required error={emailError}>
          <Input
            ref={emailRef}
            name="email"
            type="email"
            dir="ltr"
            autoComplete="email"
            inputMode="email"
            defaultValue={state?.email}
            onBlur={(e) => check(e.target.value)}
            onChange={() => setSuggested(null)}
            required
          />
        </Field>
        {suggested ? (
          <EmailSuggestion
            email={suggested}
            buttonRef={suggestion}
            onUse={() => {
              if (emailRef.current) emailRef.current.value = suggested;
              setSuggested(null);
              emailRef.current?.focus();
            }}
            onKeep={() => {
              kept.current = emailRef.current?.value.trim() ?? null;
              setSuggested(null);
              emailRef.current?.focus();
            }}
          />
        ) : null}
        <Field label={t.auth.password} required help={t.auth.passwordHint} error={passwordError}>
          <Input
            ref={passwordRef}
            name="password"
            type="password"
            dir="ltr"
            autoComplete="new-password"
            minLength={8}
            required
          />
        </Field>
        {legal ? (
          <AcceptTerms
            error={termsError}
            inputRef={acceptRef}
            onChange={(checked) => {
              setUnticked(false);
              setDealtWith(checked ? state : null);
            }}
          />
        ) : null}
        <FormError error={legal && state?.error === 'terms_required' ? undefined : state?.error} />
        <Button ref={submit} type="submit" size="lg" fullWidth loading={pending}>
          {t.auth.signup}
        </Button>
        {legal ? null : <TermsLine />}
      </form>
      <p className="mt-6 text-center text-[13px] text-muted">
        {t.auth.haveAccount}{' '}
        <Link href={toLogin} className="font-semibold text-ink underline-offset-2 hover:underline">
          {t.auth.toLogin}
        </Link>
      </p>
    </AuthCard>
  );
}

export function ForgotPasswordForm({ initialError }: { initialError?: AuthErrorKey }) {
  const { t } = useUi();
  const [state, action, pending] = useActionState<AuthState, FormData>(
    requestPasswordReset,
    initialError ? { error: initialError } : null,
  );
  const forgotEmailError = useFieldError(state?.error, 'email');
  const emailRef = useRef<HTMLInputElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  useFocusAfterAnswer(state, forgotEmailError ? emailRef : null, submit);
  return (
    <AuthCard title={t.auth.forgotTitle} subtitle={state?.sent ? t.auth.linkSent : t.auth.forgotSubtitle}>
      {state?.sent ? (
        <Button asChild variant="secondary" fullWidth>
          <Link href="/login">{t.auth.toLogin}</Link>
        </Button>
      ) : (
        <form action={action} className="flex flex-col gap-4" noValidate>
          <Field label={t.auth.email} required error={forgotEmailError}>
            <Input
              ref={emailRef}
              name="email"
              type="email"
              dir="ltr"
              autoComplete="email"
              inputMode="email"
              defaultValue={state?.email}
              required
            />
          </Field>
          <FormError error={state?.error} />
          <Button ref={submit} type="submit" size="lg" fullWidth loading={pending}>
            {t.auth.sendLink}
          </Button>
          <Link
            href="/login"
            className="text-center text-[13px] text-muted underline-offset-2 hover:underline"
          >
            {t.auth.toLogin}
          </Link>
        </form>
      )}
    </AuthCard>
  );
}

export function UpdatePasswordForm() {
  const { t } = useUi();
  const [state, action, pending] = useActionState<AuthState, FormData>(updatePassword, null);
  const passwordError = useFieldError(state?.error, 'password');
  const passwordRef = useRef<HTMLInputElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  useFocusAfterAnswer(state, passwordError ? passwordRef : null, submit);
  // saved: say so, and go on from here (the events, or the account it was changed from)
  if (state?.updated) {
    return (
      <AuthCard title={t.auth.passwordUpdatedTitle} subtitle={t.auth.passwordUpdated}>
        <div role="status" className="flex flex-col gap-2">
          <Button asChild size="lg" fullWidth>
            <Link href="/app/invitations">{t.auth.toEvents}</Link>
          </Button>
          <Button asChild variant="ghost" fullWidth>
            <Link href="/app/account">{t.auth.toAccount}</Link>
          </Button>
        </div>
      </AuthCard>
    );
  }
  const noSession = state?.error === 'session_missing';
  return (
    <AuthCard title={t.auth.updateTitle} subtitle={t.auth.updateSubtitle}>
      <form action={action} className="flex flex-col gap-4" noValidate>
        <Field label={t.auth.newPassword} required help={t.auth.passwordHint} error={passwordError}>
          <Input
            ref={passwordRef}
            name="password"
            type="password"
            dir="ltr"
            autoComplete="new-password"
            minLength={8}
            required
          />
        </Field>
        <FormError error={state?.error} />
        <Button ref={submit} type="submit" size="lg" fullWidth loading={pending}>
          {t.auth.updatePassword}
        </Button>
        {/* a way on: a new link when this one has no session, else back to the account */}
        <Link
          href={noSession ? '/auth/forgot' : '/app/account'}
          className="text-center text-[13px] text-muted underline-offset-2 hover:underline"
        >
          {noSession ? t.auth.newLink : t.auth.toAccount}
        </Link>
      </form>
    </AuthCard>
  );
}

/**
 * A one-time sign-in link from Badook Events lands here: nothing is used until the visitor clicks —
 * mail scanners and link previews only open pages (actions.ts: continueWithLink).
 */
export function ContinueForm({ tokenHash, next }: { tokenHash: string; next: string }) {
  const { t } = useUi();
  const c = t.accountPage.auth.continue;
  return (
    <AuthCard title={c.title} subtitle={c.subtitle}>
      <form action={continueWithLink} className="flex flex-col gap-3">
        <input type="hidden" name="token_hash" value={tokenHash} />
        <input type="hidden" name="next" value={next} />
        <PendingSubmit>{c.button}</PendingSubmit>
        <p className="text-center text-[12.5px] text-muted">{c.note}</p>
      </form>
    </AuthCard>
  );
}

/**
 * The button in our sign-up and password reset emails opens this: it goes on by itself, once, when the
 * page is really in front of someone. The button is for when that didn't happen.
 */
export function ConfirmForm({
  tokenHash,
  type,
  next,
}: {
  tokenHash: string;
  type: EmailLinkType;
  next: string;
}) {
  const { t } = useUi();
  const c = t.accountPage.auth.confirm;
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    let sent = false;
    const go = () => {
      if (sent || document.visibilityState !== 'visible') return;
      sent = true;
      form.current?.requestSubmit();
    };
    go();
    document.addEventListener('visibilitychange', go);
    return () => document.removeEventListener('visibilitychange', go);
  }, []);
  return (
    <AuthCard title={c.title} subtitle={c.subtitle}>
      <form ref={form} action={confirmEmailLink}>
        <input type="hidden" name="token_hash" value={tokenHash} />
        <input type="hidden" name="type" value={type} />
        <input type="hidden" name="next" value={next} />
        <PendingSubmit>{type === 'recovery' ? c.recoveryButton : c.button}</PendingSubmit>
      </form>
    </AuthCard>
  );
}
