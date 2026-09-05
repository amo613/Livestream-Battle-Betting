import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Programm-Tests (LiteSVM) laufen getrennt vom Workspace-Lauf: `npm run test:program`.
// Sie brauchen target/deploy/battle.so aus `anchor build` (DEPLOY.md). Liegen bewusst
// NICHT unter programs/ — Anchor hält jedes Verzeichnis dort für ein Programm.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  cacheDir: fileURLToPath(new URL('../node_modules/.vite/tests', import.meta.url)),
  test: {
    include: ['**/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    env: { DATABASE_URL: 'postgresql://test:test@localhost/test' },
  },
});
