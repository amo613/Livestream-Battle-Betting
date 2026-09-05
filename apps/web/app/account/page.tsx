// Konto: Login, Wallets, Faucet, Trading-Session, Abmelden. Die einzige Seite, die Privy im
// eigenen Baum mountet — hier ist ein Provider als Vorfahre unproblematisch. Alle anderen
// Seiten sprechen Privy nur über den Dienst-Root an (lib/privy-service.ts).
import type { Metadata } from 'next';
import { AccountPanel } from '../../features/account/account-panel.tsx';
import { safeNextPath } from '../../features/account/redirect.ts';
import { hasPrivySession } from '../../lib/session.ts';
import { PrivyProviders } from '../privy-providers.tsx';

export const metadata: Metadata = { title: 'Account' };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function AccountPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [session, sp] = await Promise.all([hasPrivySession(), searchParams]);
  return (
    <main style={{ maxWidth: 820 }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 20, flexWrap: 'wrap', marginBottom: 26 }}>
        <h1 className="display display-l">Account</h1>
        <span className="chip chip-warn" style={{ marginBottom: 12 }}>
          Devnet · play money
        </span>
      </div>
      <PrivyProviders>
        <AccountPanel session={session} autoLogin={first(sp.login) === '1'} next={safeNextPath(sp.next)} />
      </PrivyProviders>
    </main>
  );
}
