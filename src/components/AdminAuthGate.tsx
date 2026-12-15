import React, { useState } from 'react';
import { Lock, ShieldCheck, AlertCircle, LogOut, ExternalLink, RefreshCw, ArrowRight } from 'lucide-react';
import { useWedding } from '../context/WeddingContext';
import { BOOTSTRAPPED_ADMIN_EMAIL, FIREBASE_AUTH_HANDLER_URL } from '../lib/firebase';

export function AdminAuthGate({ children }: { children: React.ReactNode }) {
  const {
    authReady,
    user,
    isAuthorizedAdmin,
    authError,
    popupBlocked,
    unauthorizedDomainError,
    signInAdmin,
    signInAdminRedirect,
    logoutAdmin,
  } = useWedding();
  const [signingIn, setSigningIn] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#050814] flex items-center justify-center p-6">
        <div className="glass-panel rounded-xl px-8 py-6 flex items-center gap-4">
          <div className="w-5 h-5 rounded-full border-2 border-[#00FFFF] border-t-transparent animate-spin" />
          <span className="text-sm text-slate-300">Verifying administrator session...</span>
        </div>
      </div>
    );
  }

  if (user && isAuthorizedAdmin) {
    return <>{children}</>;
  }

  const isInIframe = typeof window !== 'undefined' && window.self !== window.top;
  const currentHref = typeof window !== 'undefined' ? window.location.href : '/';
  const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';

  const handleLogin = async () => {
    setSigningIn(true);
    setLocalError(null);
    try {
      await signInAdmin();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleRedirectLogin = async () => {
    setRedirecting(true);
    setLocalError(null);
    try {
      await signInAdminRedirect();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Redirect sign-in failed.');
      setRedirecting(false);
    }
  };

  const displayError = localError || authError;

  return (
    <div className="min-h-screen bg-[#050814] relative overflow-hidden flex items-center justify-center p-6">
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          background:
            'radial-gradient(circle at 20% 20%, rgba(0, 255, 255, 0.12), transparent 45%), radial-gradient(circle at 80% 75%, rgba(176, 38, 255, 0.14), transparent 50%)',
        }}
      />

      <div className="relative z-10 glass-panel max-w-md w-full rounded-2xl p-8 space-y-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2.5 text-[#00FFFF]">
            <ShieldCheck className="w-5 h-5" />
            <span className="text-xs font-medium tracking-wider uppercase text-slate-400">
              Private Administrator Access
            </span>
          </div>
          <h1 className="text-3xl font-display font-bold text-white tracking-tight">
            Wedding Manager
          </h1>
          <p className="text-sm text-slate-400 leading-relaxed">
            Restricted operations console for guest contacts, invitation media, and WhatsApp Business campaigns.
          </p>
        </div>

        {displayError && (
          <div
            className={`rounded-xl border p-3.5 flex items-start gap-2.5 text-xs ${
              popupBlocked
                ? 'border-amber-400/35 bg-amber-500/10 text-amber-100'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            <AlertCircle
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                popupBlocked ? 'text-amber-300' : 'text-rose-400'
              }`}
            />
            <div className="space-y-1.5">
              <p className="leading-relaxed">{displayError}</p>
              {unauthorizedDomainError && currentHost && (
                <p className="text-[11px] text-rose-200/80 font-mono-tabular break-all">
                  Host: {currentHost} | Handler: {FIREBASE_AUTH_HANDLER_URL}
                </p>
              )}
            </div>
          </div>
        )}

        {user && !isAuthorizedAdmin ? (
          <div className="space-y-4">
            <p className="text-xs text-slate-300">
              Signed in as <span className="font-mono-tabular text-white">{user.email}</span>. Only{' '}
              <span className="font-mono-tabular text-[#00FFFF]">{BOOTSTRAPPED_ADMIN_EMAIL}</span> is authorized.
            </p>
            <button
              type="button"
              onClick={() => void logoutAdmin()}
              className="w-full py-2.5 px-4 rounded-lg border border-slate-700 bg-slate-900/80 hover:bg-slate-800 text-sm font-medium text-slate-200 flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Switch Administrator Account
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {!popupBlocked ? (
              <button
                type="button"
                disabled={signingIn || redirecting}
                onClick={() => void handleLogin()}
                className="w-full py-3 px-4 rounded-lg btn-primary-accent text-sm flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
              >
                <Lock className="w-4 h-4" />
                {signingIn ? 'Authenticating...' : 'Sign In as Administrator'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={redirecting || signingIn}
                  onClick={() => void handleRedirectLogin()}
                  className="w-full py-3 px-4 rounded-lg btn-primary-accent text-sm flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
                >
                  <ArrowRight className="w-4 h-4" />
                  {redirecting ? 'Redirecting to Google...' : 'Continue with Redirect Sign-In'}
                </button>

                {isInIframe && (
                  <a
                    href={currentHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-2.5 px-4 rounded-lg border border-[#00FFFF]/35 bg-[#00FFFF]/10 hover:bg-[#00FFFF]/20 text-sm font-medium text-[#00FFFF] flex items-center justify-center gap-2 transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                    Open App in New Tab to Sign In
                  </a>
                )}

                <button
                  type="button"
                  disabled={signingIn || redirecting}
                  onClick={() => void handleLogin()}
                  className="w-full py-2.5 px-4 rounded-lg border border-slate-700 bg-slate-900/80 hover:bg-slate-800 text-xs font-medium text-slate-200 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {signingIn ? 'Authenticating...' : 'Retry Popup Sign-In (After Allowing Popups)'}
                </button>
              </>
            )}

            {!popupBlocked && isInIframe && (
              <div className="flex items-center justify-between pt-1 text-[11px] text-slate-400">
                <button
                  type="button"
                  disabled={redirecting || signingIn}
                  onClick={() => void handleRedirectLogin()}
                  className="hover:text-[#00FFFF] underline underline-offset-4 cursor-pointer disabled:opacity-50"
                >
                  Use redirect sign-in instead
                </button>
                <a
                  href={currentHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#00FFFF] inline-flex items-center gap-1"
                >
                  Open in new tab
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
          </div>
        )}

        <p className="text-xs text-slate-500 leading-relaxed border-t border-slate-800/80 pt-4">
          Protected by Firebase Authentication, Firestore Security Rules, and server-side token verification. Public registration is disabled.
        </p>
      </div>
    </div>
  );
}
