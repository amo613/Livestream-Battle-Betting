'use client';
// Session-Cookie vorhanden, aber kein gültiges Identity-Token (läuft nach 10 h
// ab, die Session nach 30 d): Privy einmal im Hintergrund laden, Tokens
// auffrischen lassen, dann den Server-Header neu rendern. Schlägt die
// Wiederherstellung fehl, wird es in dieser Tab-Sitzung nicht erneut versucht.
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { privyService } from '../../lib/privy-service.ts';

const FAILED_KEY = 'privy-refresh-failed';

export function SessionRefresher() {
  const router = useRouter();
  useEffect(() => {
    try {
      if (sessionStorage.getItem(FAILED_KEY)) return;
    } catch {
      /* Storage blockiert — dann eben versuchen */
    }
    let cancelled = false;
    const markFailed = () => {
      try {
        sessionStorage.setItem(FAILED_KEY, '1');
      } catch {
        /* egal */
      }
    };
    privyService
      .refreshSession()
      .then((restored) => {
        if (cancelled) return;
        if (restored) router.refresh();
        else markFailed();
      })
      .catch((err: unknown) => {
        // Root nicht ladbar / nie ready: in dieser Tab-Sitzung nicht bei jeder Seite erneut versuchen.
        console.warn('[privy] Session-Auffrischung fehlgeschlagen:', err);
        markFailed();
      });
    return () => {
      cancelled = true;
    };
  }, [router]);
  return null;
}
