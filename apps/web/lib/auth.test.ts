import { beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from 'jose';
import { ownsAddress, verifyIdentityToken } from './auth.ts';

const APP_ID = 'app-test';
const EMBEDDED = 'Emb1111111111111111111111111111111111111111';
const PHANTOM = 'Pha2222222222222222222222222222222222222222';

const linkedAccounts = [
  { type: 'email', address: 'a@b.de' },
  { type: 'wallet', address: EMBEDDED, chain_type: 'solana', wallet_client_type: 'privy', connector_type: 'embedded' },
  { type: 'wallet', address: PHANTOM, chain_type: 'solana', wallet_client_type: 'phantom', connector_type: 'injected' },
];

let privateKey: CryptoKey;
let otherKey: CryptoKey;
let keys: JWTVerifyGetKey;

beforeAll(async () => {
  const pair = await generateKeyPair('ES256');
  const other = await generateKeyPair('ES256');
  privateKey = pair.privateKey;
  otherKey = other.privateKey;
  const jwk = await exportJWK(pair.publicKey);
  keys = createLocalJWKSet({ keys: [{ ...jwk, kid: 'k1', alg: 'ES256' }] });
});

const sign = (claims: Record<string, unknown>, { key = privateKey, issuer = 'privy.io', audience = APP_ID, exp = '1h' } = {}) =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject('did:privy:abc')
    .setIssuedAt()
    .setExpirationTime(exp)
    .sign(key);

describe('verifyIdentityToken', () => {
  it('gültiges Token: Nutzer-ID + Wallets, embedded erkannt, linked_accounts als JSON-String', async () => {
    const token = await sign({ linked_accounts: JSON.stringify(linkedAccounts) });
    const viewer = await verifyIdentityToken(token, APP_ID, keys);
    expect(viewer).toEqual({
      userId: 'did:privy:abc',
      wallets: [
        { address: EMBEDDED, chainType: 'solana', embedded: true },
        { address: PHANTOM, chainType: 'solana', embedded: false },
      ],
    });
    expect(ownsAddress(viewer!, PHANTOM)).toBe(true);
    expect(ownsAddress(viewer!, 'Fremd')).toBe(false);
  });

  it('linked_accounts als Array wird ebenso akzeptiert', async () => {
    const token = await sign({ linked_accounts: linkedAccounts });
    expect((await verifyIdentityToken(token, APP_ID, keys))?.wallets).toHaveLength(2);
  });

  it('falsche Audience, fremder Schlüssel, abgelaufen, falscher Issuer ⇒ null', async () => {
    const claims = { linked_accounts: JSON.stringify(linkedAccounts) };
    expect(await verifyIdentityToken(await sign(claims, { audience: 'andere-app' }), APP_ID, keys)).toBeNull();
    expect(await verifyIdentityToken(await sign(claims, { key: otherKey }), APP_ID, keys)).toBeNull();
    expect(await verifyIdentityToken(await sign(claims, { exp: '-1h' }), APP_ID, keys)).toBeNull();
    expect(await verifyIdentityToken(await sign(claims, { issuer: 'evil.io' }), APP_ID, keys)).toBeNull();
  });

  it('gültig signiert, aber ohne erwartete Claims ⇒ null (kein Raten)', async () => {
    expect(await verifyIdentityToken(await sign({ linked_accounts: 'kein-json' }), APP_ID, keys)).toBeNull();
    expect(await verifyIdentityToken(await sign({}), APP_ID, keys)).toBeNull();
  });
});
