import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/utils/password.js';

describe('password utilities', () => {
  it('turns a password into a bcrypt hash, not plain text', async () => {
    const hash = await hashPassword('Password123!');
    expect(hash).not.toBe('Password123!');
    expect(hash.startsWith('$2')).toBe(true);
  });

  it('creates a different hash each time because of the random salt', async () => {
    const first = await hashPassword('Password123!');
    const second = await hashPassword('Password123!');
    expect(first).not.toBe(second);
  });

  it('accepts the correct password', async () => {
    const hash = await hashPassword('Password123!');
    await expect(verifyPassword('Password123!', hash)).resolves.toBe(true);
  });

  it('rejects a wrong password', async () => {
    const hash = await hashPassword('Password123!');
    await expect(verifyPassword('Password124!', hash)).resolves.toBe(false);
  });

  it('is case sensitive', async () => {
    const hash = await hashPassword('Password123!');
    await expect(verifyPassword('password123!', hash)).resolves.toBe(false);
  });

  it('rejects an empty password without throwing', async () => {
    const hash = await hashPassword('Password123!');
    await expect(verifyPassword('', hash)).resolves.toBe(false);
  });
});