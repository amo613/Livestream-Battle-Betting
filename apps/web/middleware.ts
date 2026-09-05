// Arcjet `shield` überall (PLAN.md §6). Das Faucet-Rate-Limit sitzt in der Route selbst
// (app/api/faucet/route.ts), weil es die Privy-User-ID braucht. `detectBot` ist in
// lib/arcjet.ts konfiguriert, aber nirgends angewendet: Bots dürfen handeln.
import { createMiddleware } from '@arcjet/next';
import { aj } from './lib/arcjet.ts';

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg).*)'],
};

export default createMiddleware(aj);
