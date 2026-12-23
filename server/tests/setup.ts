// Runs before every test file. A last line of defence against wiping the wrong database.
const url = process.env.DATABASE_URL ?? '';

let dbName = '';
try {
  dbName = new URL(url).pathname.replace(/^\//, '');
} catch {
  // leave dbName empty; the check below fails
}

if (!dbName.endsWith('_test')) {
  throw new Error(
    `Refusing to run tests: the database is "${dbName}", but its name must end with "_test". ` +
      'Check TEST_DATABASE_URL in server/.env.',
  );
}