import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/.next/**'],
    env: {
      DATABASE_URL: 'postgresql://test:test@localhost/test',
      NEXT_PUBLIC_PRIVY_APP_ID: 'test-app',
      NEXT_PUBLIC_PRIVY_CLIENT_ID: 'test-client',
    },
  },
});
