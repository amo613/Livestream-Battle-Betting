// Keeper-Operationen gegen das deployte Programm: Markt öffnen, Ticks posten, auflösen, voiden,
// Claims cranken. Genutzt von apps/engine (SolanaKeeper) und scripts/devnet-smoke.ts.
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction, type Connection } from '@solana/web3.js';
import { sendAndConfirmByPolling } from '../solana/confirm.ts';
import { isRateLimited } from '../solana/rpc.ts';
import { claimIx, closeMarketIx, creditCreatorsIx, marketPda, sweepCreatorIx, treasuryAtaOf, openMarketIx, postTickIx, resolveIx, setCreatorOwnerIx, setHaltIx, voidMarketIx, type BattleProgram, type OpenMarketArgs, type TickArgs } from './client.ts';
import { fetchPositions, type PositionView } from './reader.ts';

export interface KeeperOps {
  openMarket(a: OpenMarketArgs): Promise<string>;
  postTick(battleId: bigint, t: TickArgs): Promise<string>;
  setHalt(battleId: bigint, halted: boolean): Promise<string>;
  resolve(battleId: bigint, winner: 1 | 2, scoreA: bigint, scoreB: bigint, endMs: number): Promise<string>;
  voidMarket(battleId: bigint, reason: number): Promise<string>;
  /** Claims für alle offenen Positionen des Markts, 8 je Transaktion. Liefert Signaturen. `positions` spart das getProgramAccounts, wenn der Aufrufer sie schon hat. */
  crankClaims(battleId: bigint, positions?: PositionView[]): Promise<string[]>;
  /** Creator-Anteile eines abgeschlossenen Markts überweisen (PLAN §14); Signatur. */
  creditCreators(battleId: bigint, creatorA: bigint, creatorB: bigint): Promise<string>;
  /** Besitzer-Wallet nach der Bio-Verifikation eintragen. */
  setCreatorOwner(tiktokUserId: bigint, owner: PublicKey): Promise<string>;
  /** Markt-Konten schließen (PLAN §14.7), bis zu CLOSE_BATCH je Transaktion; Signaturen. Eine nicht schließbare Adresse lässt die ganze Tx scheitern, dann einzeln. */
  closeMarkets(battleIds: bigint[]): Promise<{ closed: bigint[]; failed: { battleId: bigint; error: string }[]; signatures: string[] }>;
  /** Verfallene Creator-Guthaben an die Treasury (PLAN §15.1), Bündel wie closeMarkets; 429 wirft. */
  sweepCreators(tiktokUserIds: bigint[]): Promise<{ swept: bigint[]; failed: { tiktokUserId: bigint; error: string }[]; signatures: string[] }>;
}

export const CLOSE_BATCH = 20;

const PRIORITY_FEE_MICROLAMPORTS = 20_000;

export const createKeeperOps = (connection: Connection, program: BattleProgram, keeper: Keypair, usdcMint: PublicKey): KeeperOps => {
  const send = async (ixs: Parameters<Transaction['add']>) => {
    const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_FEE_MICROLAMPORTS }), ...ixs);
    return sendAndConfirmByPolling(connection, tx, [keeper]);
  };
  return {
    openMarket: async (a) => send([await openMarketIx(program, keeper.publicKey, a)]),
    postTick: async (battleId, t) => send([await postTickIx(program, keeper.publicKey, battleId, t)]),
    setHalt: async (battleId, halted) => send([await setHaltIx(program, keeper.publicKey, battleId, halted)]),
    resolve: async (battleId, winner, scoreA, scoreB, endMs) => send([await resolveIx(program, keeper.publicKey, battleId, winner, scoreA, scoreB, endMs)]),
    voidMarket: async (battleId, reason) => send([await voidMarketIx(program, keeper.publicKey, battleId, reason)]),
    closeMarkets: async (battleIds) => {
      const closed: bigint[] = [];
      const failed: { battleId: bigint; error: string }[] = [];
      const signatures: string[] = [];
      // 429 und andere RPC-Ausfälle werden NICHT als „gescheitert“ verbucht, sondern geworfen: der Keeper weicht dann
      // auf den nächsten Key aus (acrossLanes) und versucht die restlichen Märkte später erneut.
      const one = async (id: bigint) => {
        try {
          signatures.push(await send([await closeMarketIx(program, keeper.publicKey, id)]));
          closed.push(id);
        } catch (err) {
          if (isRateLimited(err)) throw err;
          failed.push({ battleId: id, error: err instanceof Error ? (err.message.split('\n')[0] ?? '') : String(err) });
        }
      };
      for (let i = 0; i < battleIds.length; i += CLOSE_BATCH) {
        const slice = battleIds.slice(i, i + CLOSE_BATCH);
        try {
          signatures.push(await send(await Promise.all(slice.map((id) => closeMarketIx(program, keeper.publicKey, id)))));
          closed.push(...slice);
        } catch (err) {
          if (isRateLimited(err)) throw err;
          for (const id of slice) await one(id); // ein nicht schließbarer Markt darf die anderen nicht blockieren
        }
      }
      return { closed, failed, signatures };
    },
    sweepCreators: async (ids) => {
      const swept: bigint[] = [];
      const failed: { tiktokUserId: bigint; error: string }[] = [];
      const signatures: string[] = [];
      const treasury = treasuryAtaOf(usdcMint);
      const one = async (id: bigint) => {
        try {
          signatures.push(await send([await sweepCreatorIx(program, keeper.publicKey, id, treasury)]));
          swept.push(id);
        } catch (err) {
          if (isRateLimited(err)) throw err;
          failed.push({ tiktokUserId: id, error: err instanceof Error ? (err.message.split('\n')[0] ?? '') : String(err) });
        }
      };
      for (let i = 0; i < ids.length; i += CLOSE_BATCH) {
        const slice = ids.slice(i, i + CLOSE_BATCH);
        try {
          signatures.push(await send(await Promise.all(slice.map((id) => sweepCreatorIx(program, keeper.publicKey, id, treasury)))));
          swept.push(...slice);
        } catch (err) {
          if (isRateLimited(err)) throw err;
          for (const id of slice) await one(id);
        }
      }
      return { swept, failed, signatures };
    },
    creditCreators: async (battleId, creatorA, creatorB) => send([await creditCreatorsIx(program, keeper.publicKey, battleId, creatorA, creatorB, usdcMint)]),
    setCreatorOwner: async (tiktokUserId, owner) => send([await setCreatorOwnerIx(program, keeper.publicKey, tiktokUserId, owner, usdcMint)]),
    crankClaims: async (battleId, known) => {
      const market = marketPda(battleId);
      const positions = known ?? (await fetchPositions(connection, program, { market }));
      const sigs: string[] = [];
      for (let i = 0; i < positions.length; i += 8) {
        const slice = positions.slice(i, i + 8);
        const ixs = await Promise.all(
          slice.map((p) => {
            const owner = new PublicKey(p.owner);
            return claimIx(program, battleId, keeper.publicKey, owner, getAssociatedTokenAddressSync(usdcMint, owner, true), new PublicKey(p.rentPayer));
          }),
        );
        // ponytail: fehlt die Owner-ATA (nie tUSDC gehalten), scheitert die ganze Tx; dann einzeln versuchen
        try {
          sigs.push(await send(ixs));
        } catch {
          for (const ix of ixs) {
            try {
              sigs.push(await send([ix]));
            } catch (err) {
              console.warn('[keeper] claim übersprungen:', err instanceof Error ? err.message.split('\n')[0] : err);
            }
          }
        }
      }
      return sigs;
    },
  };
};
