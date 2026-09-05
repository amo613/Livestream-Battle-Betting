import type { Metadata } from 'next';
import { VaultPanel } from '../../features/vault/vault-panel.tsx';
import { primaryViewerWallet } from '../../features/account/wallets.ts';
import { readVault } from '../../lib/reads.ts';
import { sessionViewer } from '../../lib/session.ts';

export const metadata: Metadata = { title: 'Vault' };

export default async function VaultPage() {
  const viewer = await sessionViewer();
  const wallet = viewer ? primaryViewerWallet(viewer.wallets) : null;
  const data = await readVault(wallet?.address ?? null);
  return (
    <main style={{ maxWidth: 1080 }}>
      <VaultPanel initial={data} viewerAddress={wallet?.address ?? null} />
    </main>
  );
}
