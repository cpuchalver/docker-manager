import { describe, expect, it } from 'vitest';
import { SecretBox } from '../src/lib/crypto.js';
import { can, permissionsOf } from '../src/lib/rbac.js';

describe('SecretBox', () => {
  const box = new SecretBox('a'.repeat(64));

  it('round-trips and uses a fresh IV each time', () => {
    const a = box.encrypt('-----BEGIN KEY-----');
    const b = box.encrypt('-----BEGIN KEY-----');
    expect(a).not.toBe(b);
    expect(box.decrypt(a)).toBe('-----BEGIN KEY-----');
  });

  it('rejects tampered ciphertext', () => {
    const sealed = box.encrypt('secret');
    const raw = Buffer.from(sealed.slice(3), 'base64');
    raw[raw.length - 1] ^= 1;
    expect(() => box.decrypt('v1:' + raw.toString('base64'))).toThrow();
  });

  it('rejects a wrong key', () => {
    const other = new SecretBox('b'.repeat(64));
    expect(() => other.decrypt(box.encrypt('secret'))).toThrow();
  });

  it('requires a 32-byte key', () => {
    expect(() => new SecretBox('short-key-short-key-short-key-short')).toThrow(/32 bytes/);
  });
});

describe('RBAC', () => {
  it('viewer is read-only', () => {
    expect(can('viewer', 'container:logs')).toBe(true);
    expect(can('viewer', 'container:operate')).toBe(false);
    expect(can('viewer', 'stack:deploy')).toBe(false);
  });

  it('operator runs workloads but cannot delete or administer', () => {
    expect(can('operator', 'container:operate')).toBe(true);
    expect(can('operator', 'stack:deploy')).toBe(true);
    expect(can('operator', 'image:delete')).toBe(false);
    expect(can('operator', 'user:manage')).toBe(false);
  });

  it('admin has every permission', () => {
    expect(permissionsOf('admin')).toContain('server:manage');
    expect(permissionsOf('admin')).toContain('volume:delete');
  });
});
