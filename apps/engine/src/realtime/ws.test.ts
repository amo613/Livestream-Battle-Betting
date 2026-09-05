import { describe, expect, it } from "vitest";
import type { MarketState, WsMessage } from "@cbm/domain/types";
import { serialize } from "./ws.ts";

describe("ws serializer", () => {
  it("bigint wird als String gesendet und kommt verlustfrei zurück", () => {
    const market: MarketState = {
      battleId: "7681420487255739143",
      pubkey: "pk",
      status: "open",
      priceABps: 6234,
      pModelBps: 7000,
      tickId: 3,
      tauS: 120,
      l: 631_244_000n,
      rA: 123_456_789_012_345_678n,
      rB: 3_227_486_121n,
      sharesOutA: 0n,
      sharesOutB: 0n,
      collateralIn: 0n,
      housePaid: 0n,
      costBasisTotal: 0n,
      eMax: 400_000_000n,
      feeBps: 100,
      winner: null,
      priceHistory: [{ t: 1, pA: 5000 }],
    };
    const msg: WsMessage = { type: "market", t: 1_788_470_000_000, market };
    const back = JSON.parse(serialize(msg));
    expect(back.market.rA).toBe("123456789012345678");
    expect(BigInt(back.market.rA)).toBe(market.rA);
    expect(back.market.l).toBe("631244000");
    expect(back.market.battleId).toBe("7681420487255739143");
    expect(back.market.priceHistory).toEqual([{ t: 1, pA: 5000 }]);
    expect(back.type).toBe("market");
  });
});
