// Login-Rücksprung (?next=) — reine Funktionen, getestet. Übernommen aus Solana-Stock-Comparison.

// Dummy-Origin nur zum Parsen: bleibt sie nach dem Parsen erhalten, war der
// Wert ein relativer Pfad innerhalb der App.
const PARSE_BASE = 'http://cbm.invalid';

/**
 * Nur relative Pfade innerhalb der App — kein Open-Redirect über ?next=.
 * Geprüft wird NACH dem URL-Parsen: der Parser entfernt Tab/Zeilenumbrüche
 * und liest Backslashes als Slashes, deshalb würden „/\t/evil.io“ oder
 * „/\\evil.io“ einen reinen String-Check passieren und trotzdem nach außen
 * führen. Liefert den normalisierten Pfad (+ Query + Hash) oder null.
 */
export const safeNextPath = (raw: string | string[] | undefined): string | null => {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (!v || !v.startsWith('/')) return null;
  let url: URL;
  try {
    url = new URL(v, PARSE_BASE);
  } catch {
    return null;
  }
  if (url.origin !== PARSE_BASE) return null;
  return url.pathname + url.search + url.hash;
};

/** Link auf die Konto-Seite mit automatisch geöffnetem Login und optionalem Rücksprung. */
export const signInHref = (next?: string | null): string =>
  next && next !== '/account' ? `/account?login=1&next=${encodeURIComponent(next)}` : '/account?login=1';

// Privy-OAuth (Google) ist ein Voll-Redirect zurück auf die STARTSEITE des
// Logins, mit diesen Parametern. Der Code muss von einem gemounteten Privy-
// Provider eingelöst werden — auf Seiten ohne Provider übernimmt das der
// Sign-in-Button (completeSignIn), sonst bliebe der Login halb fertig.
const OAUTH_PARAMS = ['privy_oauth_code', 'privy_oauth_state', 'privy_oauth_provider'] as const;

/** Trägt die aktuelle URL einen OAuth-Rücksprung von Privy? */
export const isOAuthReturn = (search: string): boolean => {
  const params = new URLSearchParams(search);
  return params.has('privy_oauth_code') && params.has('privy_oauth_state');
};

/** Relative URL ohne die OAuth-Parameter — ein Code gilt nur einmal, ein Reload darf ihn nicht erneut einlösen. */
export const withoutOAuthParams = (href: string): string => {
  const url = new URL(href, PARSE_BASE);
  for (const key of OAUTH_PARAMS) url.searchParams.delete(key);
  return url.pathname + url.search + url.hash;
};
