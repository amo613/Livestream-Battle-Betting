// Name auf der Gewinn-Karte (PLAN §15.3): der Bild-Renderer hat nur unsere drei Latein-Schriften und lädt für alles andere
// Schriften zur Laufzeit nach (langsam, bei Arabisch stürzt der Parser ab). Regel: Emojis raus, Schmuckbuchstaben falten
// (NFKC: 𝐃𝐞𝐫 ⇒ Der); bleibt ein rein lateinischer Name, ist er die Headline, sonst der Handle (per TikTok-Regel immer ASCII).

const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[‍︎️⃣]/gu;
/** was Archivo Narrow sicher hat: Latein mit westeuropäischen Akzenten, Ziffern, gängige Satzzeichen */
const LATIN_ONLY = /^[A-Za-z0-9À-ÖØ-öø-ÿ .,'’_\-!?&+*#/:()]+$/;

export interface CardName {
  headline: string;
  /** false, wenn die Headline schon der Handle ist (sonst stünde er doppelt) */
  showHandle: boolean;
}

export const cardName = (nickname: string, displayId: string): CardName => {
  const plain = nickname.replace(EMOJI, '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  const usable = plain.length > 0 && LATIN_ONLY.test(plain) && /[A-Za-z0-9]/.test(plain);
  return usable ? { headline: plain, showHandle: plain.toLowerCase() !== displayId.toLowerCase() } : { headline: displayId, showHandle: false };
};
