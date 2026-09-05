// Session aus Sicht des Servers (übernommen aus Solana-Stock-Comparison): Privy lebt in
// einem eigenen React-Root und wird nur bei Aktionen geladen — der Header rendert den
// Login-Zustand deshalb serverseitig aus den Privy-Cookies.
import { cookies } from 'next/headers';
import { verifyPrivyIdentityToken, type Viewer } from './auth.ts';

// Privy-Doku (Cookies): `privy-session` ist der SSR-Indikator („if user has
// privy-session, they also have privy-refresh-token“); `privy-token` ist das
// kurzlebige Access-Token. Reicht eines, existiert vermutlich eine Session.
export const PRIVY_SESSION_COOKIES = ['privy-session', 'privy-refresh-token', 'privy-token'] as const;

/** Nur die Existenz der Session-Cookies — nichts wird verifiziert. */
export const hasPrivySession = async (): Promise<boolean> => {
  const jar = await cookies();
  return PRIVY_SESSION_COOKIES.some((name) => jar.has(name));
};

/** Verifizierter Nutzer aus dem Identity-Token-Cookie, sonst null (fehlt, abgelaufen, ungültig). */
export const sessionViewer = async (): Promise<Viewer | null> => {
  const token = (await cookies()).get('privy-id-token')?.value;
  return token ? verifyPrivyIdentityToken(token) : null;
};
