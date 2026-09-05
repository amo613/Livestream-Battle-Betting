'use client';
// Privy = Login + Wallet (PLAN.md §6): E-Mail, Google oder externes Solana-Wallet über
// das Privy-Modal; wer kein Wallet hat, bekommt ein embedded Solana-Wallet. Gemountet
// vom Privy-Dienst (lib/privy-root.tsx) und auf /account im Seitenbaum.
import type { ReactNode } from 'react';
import { PrivyProvider } from '@privy-io/react-auth';
import { toSolanaWalletConnectors } from '@privy-io/react-auth/solana';
import { createSolanaRpc, createSolanaRpcSubscriptions } from '@solana/kit';
import { privyConfig } from '../lib/privy.ts';

// shouldAutoConnect:false (Gotcha aus Solana-Stock-Comparison): Privys Connector
// verbindet sonst beim Mounten still das zuletzt vertraute Phantom-Konto und baut
// die Sign-in-Nachricht dafür — hat der Nutzer ein anderes Konto aktiv, signiert
// das und Privy antwortet 400. Ohne Auto-Connect wird beim Klick aufs Wallet mit
// dem dann aktiven Konto verbunden. Externe Wallets werden nach einem Reload
// deshalb nicht still wiederverbunden.
const solanaConnectors = toSolanaWalletConnectors({ shouldAutoConnect: false });
// Nur für Privys Wallet-UIs (Saldo, Signier-Fenster); Verbindung entsteht lazy.
const devnetRpc = createSolanaRpc(privyConfig.devnetRpcUrl);
const devnetRpcSubscriptions = createSolanaRpcSubscriptions(privyConfig.devnetRpcUrl.replace(/^http/, 'ws'));

export function PrivyProviders({ children }: { children: ReactNode }) {
  return (
    <PrivyProvider
      appId={privyConfig.appId}
      clientId={privyConfig.clientId}
      config={{
        loginMethods: ['email', 'google', 'wallet'],
        appearance: {
          theme: '#0c0b0a', // --bg1
          accentColor: '#d6ff3f', // --accent
          walletChainType: 'solana-only',
          walletList: ['phantom', 'backpack', 'solflare', 'detected_solana_wallets'],
          showWalletLoginFirst: false,
          landingHeader: 'Sign in',
          loginMessage: 'Email, Google or a Solana wallet. Without a wallet we create one for you.',
        },
        embeddedWallets: {
          solana: { createOnLogin: 'users-without-wallets' },
          ethereum: { createOnLogin: 'off' },
        },
        externalWallets: { solana: { connectors: solanaConnectors } },
        solana: {
          rpcs: {
            'solana:devnet': {
              rpc: devnetRpc,
              rpcSubscriptions: devnetRpcSubscriptions,
              blockExplorerUrl: 'https://solscan.io/?cluster=devnet',
            },
          },
        },
      }}
    >
      {children}
    </PrivyProvider>
  );
}
