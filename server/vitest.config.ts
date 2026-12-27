import 'dotenv/config';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Tests must never touch the development database. TEST_DATABASE_URL points at a separate
// database, and tests/setup.ts refuses to run unless its name ends in "_test".
// The fallback below only lets the pure unit tests load without a .env file.
const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ?? 'postgresql://test:test@localhost:5433/support_test';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['./tests/setup.ts'],
    // Integration test files share one database, so they must run one after another.
    fileParallelism: false,
    testTimeout: 15_000,
    hookTimeout: 15_000,
    env: {
      NODE_ENV: 'test',
      PORT: '5001',
      CLIENT_URL: 'http://localhost:5173',
      DATABASE_URL: testDatabaseUrl,
      // Test-only value, not a real secret.
      JWT_ACCESS_SECRET: 'test-only-secret-that-is-at-least-32-characters-long',
      ACCESS_TOKEN_TTL_SECONDS: '900',
      REFRESH_TOKEN_TTL_DAYS: '7',
      // Uploaded test files go to a temporary folder outside the project.
      UPLOAD_DIR: path.join(os.tmpdir(), 'support-ai-platform-test-uploads'),
    },
  },
});