import type { Metadata } from 'next';
import Link from 'next/link';
import { Portfolio } from '../../features/portfolio/portfolio.tsx';
import { primaryViewerWallet } from '../../features/account/wallets.ts';
import { signInHref } from '../../features/account/redirect.ts';
import { readPortfolio } from '../../lib/reads.ts';
import { sessionViewer } from '../../lib/session.ts';

export const metadata: Metadata = { title: 'Positions' };

export default async function MePage() {
  const viewer = await sessionViewer();
  if (!viewer) {
    return (
      <main style={{ maxWidth: 1080 }}>
        <h1 className="display display-l" style={{ marginBottom: 26 }}>
          Your positions
        </h1>
        <div className="empty">
          <div className="display">Signed out</div>
          <div className="meta">Sign in to see positions and history.</div>
          <Link href={signInHref('/me')} className="btn btn-outline">
            Sign in
          </Link>
        </div>
      </main>
    );
  }
  const wallet = primaryViewerWallet(viewer.wallets);
  const data = await readPortfolio(
    viewer.userId,
    viewer.wallets.map((w) => w.address),
  );
  return (
    <main style={{ maxWidth: 1080 }}>
      <Portfolio initial={data} viewerAddress={wallet?.address ?? null} />
    </main>
  );
}
