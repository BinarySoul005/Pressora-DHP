import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { setAuthToken } from '../lib/apiClient';
import { syncUserProfile } from '../lib/supabaseDb';
import { dispatchAndLogEmail } from '../lib/emailClient';
import { useToast } from './ToastProvider';
import type { UserProfile } from '../lib/types';

interface AuthViewProps {
  nextPath: string;
  unverifiedEmail?: string | null;
  onAuthSuccess: (user: Omit<UserProfile, 'passwordHash'>, redirectTo: string) => void;
}

function friendlySupabaseAuthError(err: unknown): string {
  if (err instanceof Error) {
    if (/invalid login credentials/i.test(err.message)) return 'Invalid email or password.';
    if (/already registered|already exists/i.test(err.message)) {
      return 'An account with this email already exists. Try signing in.';
    }
    if (/password/i.test(err.message)) return 'Password should be at least 6 characters.';
  }
  return err instanceof Error ? err.message : 'Authentication failed';
}

export function AuthView({ nextPath, unverifiedEmail, onAuthSuccess }: AuthViewProps) {
  const { toastSuccess, toastError, toastInfo } = useToast();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(
    unverifiedEmail || null
  );

  const finishVerifiedLogin = async (
    overrides?: { fullName?: string; companyName?: string; phone?: string },
    sendWelcome = false
  ) => {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    const authUser = sessionData.session?.user;
    if (sessionError) throw sessionError;
    if (!authUser) return;
    setAuthToken(sessionData.session!.access_token);
    const profile = await syncUserProfile({
      uid: authUser.id,
      email: authUser.email || '',
      emailVerified: Boolean(authUser.confirmed_at),
      displayName: String(authUser.user_metadata?.full_name || ''),
    }, overrides);

    if (sendWelcome && authUser.confirmed_at) {
      void dispatchAndLogEmail({
        userId: profile.id,
        to: profile.email,
        subject: 'Welcome to Pressora Print Studio',
        text: `Hello ${profile.fullName},\n\nYour Pressora account is ready. Configure custom print specs, save designs, and track digital proofs anytime.\n\nPressora Print Studio`,
        eventType: 'WELCOME',
      });
    }

    const fallbackDest = profile.role === 'admin' ? '/admin' : '/dashboard';
    const destination = nextPath && nextPath !== '/auth' ? nextPath : fallbackDest;
    toastSuccess(`Signed in as ${profile.fullName}`, profile.email);
    onAuthSuccess(profile, destination);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      if (mode === 'register') {
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth`,
            data: {
              full_name: fullName.trim(),
              company_name: companyName.trim(),
              phone: phone.trim(),
            },
          },
        });
        if (error) throw error;
        if (!data.user?.confirmed_at) {
          setPendingVerificationEmail(data.user?.email || cleanEmail);
          toastInfo(
            'Verification email sent',
            `Check ${data.user?.email || cleanEmail} and verify your email to unlock your workspace.`
          );
          return;
        }
        await finishVerifiedLogin(
          { fullName: fullName.trim(), companyName: companyName.trim(), phone: phone.trim() },
          true
        );
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (error) throw error;
        if (!data.user.confirmed_at) {
          setPendingVerificationEmail(data.user.email || cleanEmail);
          toastInfo(
            'Email verification required',
            'Please verify your email link before accessing orders or proofs.'
          );
          return;
        }
        await finishVerifiedLogin(undefined, false);
      }
    } catch (err) {
      const msg = friendlySupabaseAuthError(err);
      setError(msg);
      toastError(mode === 'register' ? 'Registration failed' : 'Sign-in failed', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    if (!pendingVerificationEmail) return;
    setBusy(true);
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: pendingVerificationEmail,
      });
      if (error) throw error;
      toastSuccess('Verification email resent', pendingVerificationEmail);
    } catch (err) {
      toastError('Could not resend verification email', friendlySupabaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCheckVerified = async () => {
    setBusy(true);
    try {
      const { data } = await supabase.auth.refreshSession();
      if (data.session?.user.confirmed_at) {
        setPendingVerificationEmail(null);
        await finishVerifiedLogin(
          fullName.trim() || companyName.trim() || phone.trim()
            ? { fullName: fullName.trim(), companyName: companyName.trim(), phone: phone.trim() }
            : undefined,
          mode === 'register'
        );
      } else {
        toastError('Not verified yet', 'Click the verification link in your inbox, then try again.');
      }
    } catch (err) {
      toastError('Verification check failed', friendlySupabaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchAccount = async () => {
    await supabase.auth.signOut();
    setAuthToken(null);
    setPendingVerificationEmail(null);
    setError(null);
  };

  return (
    <div className="max-w-md mx-auto px-5 py-14">
      <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-7 space-y-6 shadow-xs">
        <div className="border-b border-[#141413]/10 dark:border-white/10 pb-4">
          <p className="eyebrow">Supabase Authentication · Role Isolated</p>
          <h1 className="text-2xl font-bold mt-1 text-[#141413] dark:text-[#F4F4F0]">
            {mode === 'login' ? 'Sign in to' : 'Create your'} Pressora account
          </h1>
        </div>

        {pendingVerificationEmail ? (
          <div className="space-y-4 bg-[#FAF3E2] dark:bg-[#B47B18]/15 border border-[#E5CF9E] dark:border-[#ECC269]/35 rounded-xl p-4">
            <p className="eyebrow text-[#855E10] dark:text-[#ECC269]">Email Verification Needed</p>
            <p className="text-xs text-[#4A4A46] dark:text-[#D6D6D0] leading-relaxed">
              We sent a verification link to <strong>{pendingVerificationEmail}</strong>. Please open
              that link to confirm your address before saving designs or placing orders.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleCheckVerified}
                className="px-3.5 py-2 rounded-lg bg-[#C82D1B] hover:bg-[#A92314] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Checking...' : "I've Verified — Continue"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleResendVerification}
                className="px-3 py-2 rounded-lg border border-[#141413]/15 dark:border-white/15 bg-white dark:bg-[#141412] text-xs font-mono-spec text-[#141413] dark:text-[#F4F4F0] cursor-pointer"
              >
                Resend Link
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSwitchAccount}
                className="px-3 py-2 rounded-lg text-xs font-mono-spec text-[#6B6B65] dark:text-[#B8B8B0] hover:underline cursor-pointer"
              >
                Switch Account
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex gap-2 p-1 rounded-xl bg-[#F5F5F3] dark:bg-[#141412] border border-[#141413]/12 dark:border-white/12">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex-1 py-2 rounded-lg text-xs font-mono-spec uppercase transition-colors cursor-pointer ${
                  mode === 'login'
                    ? 'bg-[#141413] dark:bg-[#D63D29] text-white'
                    : 'text-[#4A4A46] dark:text-[#B8B8B0]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`flex-1 py-2 rounded-lg text-xs font-mono-spec uppercase transition-colors cursor-pointer ${
                  mode === 'register'
                    ? 'bg-[#141413] dark:bg-[#D63D29] text-white'
                    : 'text-[#4A4A46] dark:text-[#B8B8B0]'
                }`}
              >
                Register
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <>
                  <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                    Full Name
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Aarav Sharma"
                      className="mt-1 w-full h-10 px-3 rounded-xl border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-sm text-[#141413] dark:text-[#F4F4F0]"
                    />
                  </label>
                  <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                    Company / Club Name (Optional)
                    <input
                      type="text"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Peak Trail Collective"
                      className="mt-1 w-full h-10 px-3 rounded-xl border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-sm text-[#141413] dark:text-[#F4F4F0]"
                    />
                  </label>
                  <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                    Phone / WhatsApp (Optional)
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 98200 12345"
                      className="mt-1 w-full h-10 px-3 rounded-xl border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-sm text-[#141413] dark:text-[#F4F4F0]"
                    />
                  </label>
                </>
              )}

              <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                Email Address
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-sm text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>

              <div className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                <label htmlFor="auth-password">Password</label>
                <div className="relative mt-1">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-10 pl-3 pr-10 rounded-xl border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-sm text-[#141413] dark:text-[#F4F4F0]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    title={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-[#4A4A46] hover:text-[#141413] dark:text-[#B8B8B0] dark:hover:text-[#F4F4F0] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#C82D1B] rounded-r-xl"
                  >
                    {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                </div>
              </div>

              {error && (
                <p className="text-xs bg-[#FCECE9] dark:bg-[#D63D29]/20 border border-[#F2C2BA] dark:border-[#FF8A78]/40 text-[#9E1F11] dark:text-[#FF8A78] px-3 py-2 rounded-xl">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-3 rounded-xl bg-[#C82D1B] hover:bg-[#A92314] dark:bg-[#D63D29] dark:hover:bg-[#E64E3A] text-white font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Authenticating...' : mode === 'login' ? 'Sign In →' : 'Create Account →'}
              </button>
            </form>
          </>
        )}

      </div>
    </div>
  );
}
