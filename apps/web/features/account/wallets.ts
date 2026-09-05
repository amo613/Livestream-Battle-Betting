// Reine Helfer rund um Privys User-Objekt (übernommen aus Solana-Stock-Comparison): welche
// Solana-Wallets hängen am Konto, welches ist das embedded (Privy) Wallet, wie wird es angezeigt.
import type { LinkedAccountWithMetadata, User } from '@privy-io/react-auth';

export interface SolanaWalletInfo {
  address: string;
  /** Privy-verwaltet (embedded) — nur dafür gibt es den Private-Key-Export. */
  embedded: boolean;
  /** walletClientType von Privy ('privy', 'phantom', 'backpack' …), null wenn unbekannt. */
  client: string | null;
}

type LinkedWallet = Extract<LinkedAccountWithMetadata, { type: 'wallet' }>;

const isSolanaWallet = (a: LinkedAccountWithMetadata): a is LinkedWallet => a.type === 'wallet' && a.chainType === 'solana';

const isEmbedded = (w: LinkedWallet): boolean => w.connectorType === 'embedded' || w.walletClientType === 'privy';

/** Solana-Wallets eines Nutzers: embedded zuerst, danach externe in Verknüpfungsreihenfolge. */
export const solanaWallets = (user: Pick<User, 'linkedAccounts'> | null | undefined): SolanaWalletInfo[] => {
  if (!user) return [];
  const wallets = user.linkedAccounts.filter(isSolanaWallet).map((w) => ({
    address: w.address,
    embedded: isEmbedded(w),
    client: w.walletClientType ?? null,
  }));
  return [...wallets.filter((w) => w.embedded), ...wallets.filter((w) => !w.embedded)];
};

export const embeddedSolanaWallet = (wallets: SolanaWalletInfo[]): SolanaWalletInfo | null => wallets.find((w) => w.embedded) ?? null;

/** Header-Wallet aus dem verifizierten Identity-Token: embedded zuerst, sonst erstes Solana-Wallet. */
export const primaryViewerWallet = <W extends { chainType: string; embedded: boolean }>(wallets: W[]): W | null => {
  const solana = wallets.filter((w) => w.chainType === 'solana');
  return solana.find((w) => w.embedded) ?? solana[0] ?? null;
};

/** 7xF3…9kQ — für Header und Listen; die volle Adresse steht auf /account. */
export const shortAddress = (address: string): string =>
  address.length <= 12 ? address : `${address.slice(0, 4)}…${address.slice(-4)}`;

const WALLET_CLIENT_LABEL: Record<string, string> = {
  privy: 'embedded',
  phantom: 'Phantom',
  backpack: 'Backpack',
  solflare: 'Solflare',
};

export const walletClientLabel = (client: string | null): string => (client == null ? 'Wallet' : (WALLET_CLIENT_LABEL[client] ?? client));

export interface LoginIdentity {
  who: string;
  via: 'Google' | 'Email' | 'Wallet';
}

/** Womit der Nutzer angemeldet ist — Google vor E-Mail vor reinem Wallet-Login. */
export const loginIdentity = (user: Pick<User, 'google' | 'email' | 'linkedAccounts'> | null | undefined): LoginIdentity | null => {
  if (!user) return null;
  if (user.google) return { who: user.google.email, via: 'Google' };
  if (user.email) return { who: user.email.address, via: 'Email' };
  const wallet = solanaWallets(user)[0];
  return wallet ? { who: shortAddress(wallet.address), via: 'Wallet' } : null;
};
