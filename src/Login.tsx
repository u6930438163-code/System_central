import React, { lazy, Suspense, useState, useEffect } from 'react';
import { Lock } from 'lucide-react';
import {
  claimOperatorAdminPasscode,
  ensureOperatorShieldSession,
  fetchShieldAuthMode,
  getOperatorShieldSession,
  restoreOperatorShieldSession,
  type ShieldAuthMode,
} from './core/clientShieldSession';

const AuthenticatedApp = lazy(() => import('./App'));

export default function App() {
  const [authorized, setAuthorized] = useState(false);
  const [checking, setChecking] = useState(true);
  const [authMode, setAuthMode] = useState<ShieldAuthMode>('token_required');
  const [minPasscodeLen, setMinPasscodeLen] = useState(12);
  const [adminToken, setAdminToken] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [loginError, setLoginError] = useState('');

  useEffect(() => {
    let active = true;
    const syncAuthMode = () => {
      void fetchShieldAuthMode().then((info) => {
        if (active) {
          setAuthMode(info.mode);
          setMinPasscodeLen(info.minLength);
        }
      });
    };
    const requireAuth = () => {
      if (active) {
        setAuthorized(false);
        syncAuthMode();
      }
    };
    window.addEventListener('shadow:authentication-required', requireAuth);

    void (async () => {
      const existing = getOperatorShieldSession() ?? (await restoreOperatorShieldSession());
      if (existing) {
        if (active) {
          setAuthorized(true);
          setChecking(false);
        }
        return;
      }
      const info = await fetchShieldAuthMode();
      if (!active) return;
      setAuthMode(info.mode);
      setMinPasscodeLen(info.minLength);
      if (info.mode === 'loopback') {
        const session = await ensureOperatorShieldSession();
        if (active) {
          setAuthorized(Boolean(session));
          setChecking(false);
        }
        return;
      }
      setAuthorized(false);
      setChecking(false);
    })();

    return () => {
      active = false;
      window.removeEventListener('shadow:authentication-required', requireAuth);
    };
  }, []);

  if (authorized) {
    return (
      <Suspense fallback={<p role="status" className="p-6 text-slate-200">Ładowanie mostka Statek Mitek_1 ⇄ Statek Mitek_1…</p>}>
        <AuthenticatedApp />
      </Suspense>
    );
  }

  if (checking && !adminToken && !confirmPasscode) {
    return (
      <main className="min-h-dvh flex items-center justify-center bg-[#07090e] text-slate-200 p-6">
        <div className="rounded-lg border border-slate-800 bg-[#0f141e] px-6 py-4 text-sm">
          Weryfikacja szyfrowanego kanału Statek Mitek_1…
        </div>
      </main>
    );
  }

  const isClaimFlow = authMode === 'claim_required';

  return (
    <main className="min-h-dvh flex items-center justify-center bg-[#07090e] text-slate-100 p-6">
      <form
        className="w-full max-w-md space-y-4 rounded-lg border border-slate-800 bg-[#0f141e] p-6"
        onSubmit={async (event) => {
          event.preventDefault();
          setChecking(true);
          setLoginError('');
          if (isClaimFlow) {
            if (adminToken.trim().length < minPasscodeLen) {
              setChecking(false);
              setLoginError(`Hasło operatora musi mieć co najmniej ${minPasscodeLen} znaków.`);
              return;
            }
            if (adminToken !== confirmPasscode) {
              setChecking(false);
              setLoginError('Wpisane hasła nie są identyczne.');
              return;
            }
            const res = await claimOperatorAdminPasscode(adminToken.trim(), 'Mateusz Mitek');
            setAdminToken('');
            setConfirmPasscode('');
            setChecking(false);
            if (res.ok) {
              setAuthorized(true);
            } else {
              setLoginError(res.error);
              const info = await fetchShieldAuthMode();
              setAuthMode(info.mode);
            }
            return;
          }
          const session = await ensureOperatorShieldSession('Mateusz Mitek', adminToken.trim());
          setAdminToken('');
          setChecking(false);
          setAuthorized(Boolean(session));
          if (!session) {
            setLoginError('Nie udało się uwierzytelnić. Sprawdź hasło operatora lub SHADOW_ADMIN_TOKEN.');
          }
        }}
      >
        <div className="flex items-center gap-2.5 border-b border-slate-800/80 pb-3">
          <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-cyan-400" aria-hidden="true">
            <polygon points="12,2 21,19 12,15 3,19" fill="currentColor" />
          </svg>
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-cyan-300">
              MitekOS ShadowVM · Statek Mitek_1
            </p>
            <h1 className="font-display text-base font-semibold text-slate-100 flex items-center gap-1.5">
              <Lock className="h-4 w-4 text-cyan-400" />
              <span>
                {isClaimFlow
                  ? 'Konfiguracja dostępu operatora'
                  : 'Uwierzytelnienie enklawy 1:1'}
              </span>
            </h1>
          </div>
        </div>
        <p className="text-sm text-slate-300">
          {isClaimFlow
            ? `Dostęp do systemu operacyjnego MitekOS ShadowVM na Statku Mitek_1 wymaga utworzenia hasła głównego (min. ${minPasscodeLen} znaków) dla operatora Mateusz Mitek.`
            : 'Połączenie z MitekOS ShadowVM (Statek Mitek_1) jest chronione blokadą antypodsłuchową 1:1 oraz tunelem Double VPN. Wprowadź hasło operatora lub SHADOW_ADMIN_TOKEN.'}
        </p>
        <label className="block space-y-1 text-xs text-slate-300">
          <span>{isClaimFlow ? `Nowe hasło operatora (min. ${minPasscodeLen} znaków)` : 'Hasło / Token administratora'}</span>
          <input
            aria-label={isClaimFlow ? 'Nowe hasło operatora' : 'Token administratora'}
            type="password"
            autoComplete={isClaimFlow ? 'new-password' : 'current-password'}
            minLength={isClaimFlow ? minPasscodeLen : 1}
            className="w-full rounded-md border border-slate-700 bg-[#07090e] p-3 text-sm text-slate-100"
            value={adminToken}
            onChange={(event) => setAdminToken(event.target.value)}
          />
        </label>
        {isClaimFlow && (
          <label className="block space-y-1 text-xs text-slate-300">
            <span>Powtórz hasło operatora</span>
            <input
              aria-label="Powtórz hasło operatora"
              type="password"
              autoComplete="new-password"
              minLength={minPasscodeLen}
              className="w-full rounded-md border border-slate-700 bg-[#07090e] p-3 text-sm text-slate-100"
              value={confirmPasscode}
              onChange={(event) => setConfirmPasscode(event.target.value)}
            />
          </label>
        )}
        {loginError && <p role="alert" className="text-sm text-red-300">{loginError}</p>}
        <button
          type="submit"
          disabled={checking || !adminToken.trim() || (isClaimFlow && !confirmPasscode.trim())}
          className="w-full cursor-pointer rounded-md bg-cyan-600 hover:bg-cyan-500 p-3 text-sm font-semibold text-slate-950 disabled:opacity-50"
        >
          {checking ? 'Sprawdzanie…' : isClaimFlow ? 'Utwórz hasło i otwórz mostek Mitek_1' : 'Zaloguj'}
        </button>
      </form>
    </main>
  );
}
