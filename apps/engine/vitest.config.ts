import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    env: { DATABASE_URL: 'postgresql://test:test@localhost/test' },
  },
});
