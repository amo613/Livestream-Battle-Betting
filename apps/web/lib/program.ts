// Serverseitiger Zugriff aufs battle-Programm (Route-Handler). Nie in Client-Komponenten importieren
// (@anchor-lang/core läuft nur nativ im Server, siehe next.config serverExternalPackages).
import { PublicKey } from '@solana/web3.js';
import { env } from '@cbm/domain/env';
import { createBattleProgram, type BattleProgram } from '@cbm/domain/program/client';
import type { BuildContext } from '@cbm/domain/program/tx';
import { getDevnetConnection } from './solana.ts';

let _program: BattleProgram | undefined;
export const getProgram = (): BattleProgram => (_program ??= createBattleProgram(getDevnetConnection()));

export const usdcMint = (): PublicKey => {
  if (!env.TEST_USDC_MINT) throw new Error('TEST_USDC_MINT fehlt');
  return new PublicKey(env.TEST_USDC_MINT);
};

export const buildContext = (): BuildContext => ({ connection: getDevnetConnection(), program: getProgram(), usdcMint: usdcMint() });
