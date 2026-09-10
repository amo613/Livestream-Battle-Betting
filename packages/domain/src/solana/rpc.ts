// RPC-Fehlerklassen, die Keeper und Scripts gleich behandeln müssen.

/** 429 von Helius/Alchemy: web3.js wirft „429 Too Many Requests“, Helius auch JSON-RPC -32429 „rate limited“. */
export const isRateLimited = (e: unknown): boolean => /429|rate limited/i.test(String((e as { message?: string })?.message ?? e));
