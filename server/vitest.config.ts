import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Fixed values so tests don't depend on your personal .env file
    // and run identically in CI. These are test-only, not real secrets.
    env: {
      NODE_ENV: 'test',
      PORT: '5001',
      CLIENT_URL: 'http://localhost:5173',
      DATABASE_URL: 'postgresql://test:test@localhost:5433/test_db',
      JWT_ACCESS_SECRET: 'test-only-secret-that-is-at-least-32-characters-long',
      ACCESS_TOKEN_TTL_SECONDS: '900',
      REFRESH_TOKEN_TTL_DAYS: '7',
    },
  },
});