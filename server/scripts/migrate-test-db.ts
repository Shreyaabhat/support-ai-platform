import 'dotenv/config';
import { execSync } from 'node:child_process';

const url = process.env.TEST_DATABASE_URL;
if (!url) {
  console.error('TEST_DATABASE_URL is not set in server/.env');
  process.exit(1);
}

const dbName = new URL(url).pathname.replace(/^\//, '');
if (!dbName.endsWith('_test')) {
  console.error(`Refusing to migrate "${dbName}": the test database name must end with "_test".`);
  process.exit(1);
}

console.log(`Applying migrations to test database "${dbName}"...`);
// Prisma reads DATABASE_URL, so we hand it the test URL for this one command only.
execSync('npx prisma migrate deploy', {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: url },
});