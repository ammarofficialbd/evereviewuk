'use client';

import { useState } from 'react';
import {
  Building2,
  Loader2,
  LogIn,
  Mail,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { useFirebase } from './FirebaseProvider';

export function AuthOptionsPanel({
  title = 'Sign In to Open Your Business Profile',
  subtitle = 'Use Google, your Email / Unique Username, or continue as a Guest to explore.',
}: {
  title?: string;
  subtitle?: string;
}) {
  const {
    authBusy,
    authError,
    clearAuthError,
    signInWithGoogle,
    signInWithEmailOrUsername,
    signUpWithEmail,
    signInAsGuest,
  } = useFirebase();

  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'signin') {
      await signInWithEmailOrUsername({ identifier, password });
    } else {
      await signUpWithEmail({ email, password, username });
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-[#DFDDD0] p-6 sm:p-8 max-w-md mx-auto space-y-5 shadow-sm">
      <div className="text-center space-y-2">
        <div className="w-12 h-12 rounded-xl bg-[#EDE722] text-[#0B1219] flex items-center justify-center mx-auto">
          <Building2 className="w-6 h-6" aria-hidden="true" />
        </div>
        <h2 className="font-display text-2xl sm:text-3xl font-extrabold italic uppercase text-[#0B1219]">
          {title}
        </h2>
        <p className="text-xs sm:text-sm text-[#5A606B] leading-relaxed">
          {subtitle}
        </p>
      </div>

      {/* Primary Google SSO */}
      <button
        type="button"
        disabled={authBusy}
        onClick={() => void signInWithGoogle()}
        className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#EDE722] text-[#0B1219] text-xs font-extrabold uppercase tracking-wider hover:bg-[#F5F049] transition-colors disabled:opacity-60"
      >
        <LogIn className="w-4 h-4" aria-hidden="true" />
        <span>{authBusy ? 'Signing in...' : 'Sign in with Google'}</span>
      </button>

      <div className="relative flex items-center py-1">
        <div className="flex-grow border-t border-[#DFDDD0]" />
        <span className="shrink mx-3 text-[10px] font-bold uppercase tracking-wider text-[#5A606B]">
          Or use Email / Username
        </span>
        <div className="flex-grow border-t border-[#DFDDD0]" />
      </div>

      {/* Mode Switcher */}
      <div className="flex gap-1.5 p-1 bg-[#FAF9F5] rounded-xl border border-[#DFDDD0]">
        <button
          type="button"
          onClick={() => {
            setMode('signin');
            clearAuthError();
          }}
          className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-colors ${
            mode === 'signin'
              ? 'bg-[#08141E] text-[#EDE722]'
              : 'text-[#5A606B] hover:text-[#08141E]'
          }`}
        >
          Sign In
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('signup');
            clearAuthError();
          }}
          className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-colors ${
            mode === 'signup'
              ? 'bg-[#08141E] text-[#EDE722]'
              : 'text-[#5A606B] hover:text-[#08141E]'
          }`}
        >
          Create Account
        </button>
      </div>

      <form onSubmit={handleEmailSubmit} className="space-y-3 text-left">
        {mode === 'signin' ? (
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider mb-1 text-[#0B1219]">
              Email or Username
            </label>
            <input
              type="text"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="rahim_dhaka or you@example.com"
              className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
            />
          </div>
        ) : (
          <>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider mb-1 text-[#0B1219]">
                Unique Username
              </label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="rahim_dhaka (letters, numbers, _)"
                className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider mb-1 text-[#0B1219]">
                Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
              />
            </div>
          </>
        )}

        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider mb-1 text-[#0B1219]">
            Password
          </label>
          <input
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 6 characters"
            className="w-full px-3 py-2 rounded-lg border border-[#DFDDD0] bg-[#FAF9F5] text-sm"
          />
        </div>

        {authError && (
          <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
            {authError}
          </div>
        )}

        <button
          type="submit"
          disabled={authBusy}
          className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 rounded-xl bg-[#08141E] text-white text-xs font-extrabold uppercase tracking-wider hover:bg-[#102233] transition-colors disabled:opacity-60"
        >
          {authBusy ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : mode === 'signin' ? (
            <Mail className="w-4 h-4" />
          ) : (
            <UserPlus className="w-4 h-4" />
          )}
          <span>{mode === 'signin' ? 'Sign In with Password' : 'Create Account'}</span>
        </button>
      </form>

      {/* Guest Sign-In */}
      <button
        type="button"
        disabled={authBusy}
        onClick={() => void signInAsGuest()}
        className="w-full inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-xl border border-[#DFDDD0] bg-[#FAF9F5] text-[#0B1219] text-xs font-bold hover:bg-[#F0EFE7] transition-colors disabled:opacity-60"
      >
        <UserCheck className="w-4 h-4 text-[#16B59C]" />
        <span>Continue as Guest (Browse & Drafts Only)</span>
      </button>
    </div>
  );
}
