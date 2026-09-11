import { describe, expect, it } from 'vitest';
import { cardName } from './share-name.ts';

describe('cardName', () => {
  it('lateinische Namen bleiben, Schmuckbuchstaben werden gefaltet, Emojis entfernt', () => {
    expect(cardName('BADBOYBOU', 'badboybou')).toEqual({ headline: 'BADBOYBOU', showHandle: false });
    expect(cardName('Der Freche Prinz', 'derfrecheprinz')).toEqual({ headline: 'Der Freche Prinz', showHandle: true });
    expect(cardName('𝐃𝐞𝐫 𝐅𝐫𝐞𝐜𝐡𝐞 𝐏𝐫𝐢𝐧𝐳', 'derfrecheprinz')).toEqual({ headline: 'Der Freche Prinz', showHandle: true });
    expect(cardName('𝓯𝓮𝓻𝓪𝓼 🥷🏼 🇩🇪', 'feras.las')).toEqual({ headline: 'feras', showHandle: true });
    expect(cardName('🇮🇱🇺🇸miriam_🇮🇱🇺🇸', 'israel_americaa')).toEqual({ headline: 'miriam_', showHandle: true });
    expect(cardName('Zoë & Léon ❤️', 'zoe.leon')).toEqual({ headline: 'Zoë & Léon', showHandle: true });
  });
  it('alles andere ⇒ Handle als Headline, ohne zweite Handle-Zeile', () => {
    expect(cardName('🦅⚔ الكاسر السوري ⚔🦅', 'alksir')).toEqual({ headline: 'alksir', showHandle: false });
    expect(cardName('👑الملكهNano👑', 'nano.q')).toEqual({ headline: 'nano.q', showHandle: false });
    expect(cardName('Дима Ковальчук', 'dima')).toEqual({ headline: 'dima', showHandle: false });
    expect(cardName('hozan khder ༒', 'hozan')).toEqual({ headline: 'hozan', showHandle: false });
    expect(cardName('* ࿐M͜͡ 𓆩♡𓆪 ࿐ *', 'm.m')).toEqual({ headline: 'm.m', showHandle: false });
    expect(cardName('🔥🔥🔥', 'fire')).toEqual({ headline: 'fire', showHandle: false }); // nur Emojis ⇒ leer
    expect(cardName('', 'empty')).toEqual({ headline: 'empty', showHandle: false });
  });
});
