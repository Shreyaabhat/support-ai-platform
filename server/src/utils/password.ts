import bcrypt from 'bcryptjs';

// 10 rounds is the common default: slow enough to resist guessing,
// fast enough that login doesn't feel sluggish.
const SALT_ROUNDS = 10;

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, SALT_ROUNDS);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}