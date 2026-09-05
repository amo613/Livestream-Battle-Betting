import { describe, expect, it } from 'vitest';
import { isOAuthReturn, safeNextPath, signInHref, withoutOAuthParams } from './redirect.ts';

describe('redirect', () => {
  it('safeNextPath lässt nur relative App-Pfade durch', () => {
    expect(safeNextPath('/b/123?x=1#y')).toBe('/b/123?x=1#y');
    expect(safeNextPath('https://evil.io')).toBeNull();
    expect(safeNextPath('//evil.io')).toBeNull();
    expect(safeNextPath('/\\evil.io')).toBeNull();
    expect(safeNextPath('/\t/evil.io')).toBeNull();
    expect(safeNextPath(undefined)).toBeNull();
    expect(safeNextPath(['/me', '/x'])).toBe('/me');
  });

  it('signInHref und OAuth-Parameter', () => {
    expect(signInHref('/vault')).toBe('/account?login=1&next=%2Fvault');
    expect(signInHref('/account')).toBe('/account?login=1');
    expect(isOAuthReturn('?privy_oauth_code=a&privy_oauth_state=b')).toBe(true);
    expect(isOAuthReturn('?privy_oauth_code=a')).toBe(false);
    expect(withoutOAuthParams('/b/1?privy_oauth_code=a&privy_oauth_state=b&privy_oauth_provider=google&keep=1#h')).toBe('/b/1?keep=1#h');
  });
});
