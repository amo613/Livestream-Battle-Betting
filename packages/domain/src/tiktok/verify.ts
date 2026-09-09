// Profil-Verifikation per Code in der Bio (PLAN §14): reine Funktionen, die Route ruft sie mit dem Profil-Abruf auf.
import { randomInt } from 'node:crypto';

/** Zeichen ohne Verwechslungsgefahr (kein l, o, 0, 1); 8 Stellen ≈ 1,1 Billionen Codes. */
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
export const CLAIM_CODE_PREFIX = 'cbm-';
export const CLAIM_CODE_TTL_MS = 30 * 60_000;
/** Prüfversuche je Nutzer und 30 min (Arcjet in der Route) */
export const CLAIM_MAX_ATTEMPTS = 5;

export const newClaimCode = (): string => CLAIM_CODE_PREFIX + Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

export const isClaimCode = (s: string): boolean => new RegExp(`^${CLAIM_CODE_PREFIX}[${ALPHABET}]{8}$`).test(s);

/** Code steht in der Bio, Groß/Klein egal, auch mitten im Text. */
export const bioHasCode = (bio: string | null | undefined, code: string): boolean => (bio ?? '').toLowerCase().includes(code.toLowerCase());
