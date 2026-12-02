import test from 'node:test';
import assert from 'node:assert/strict';
import { newId } from '../lib/id';

test('newId returns UUID-shaped ids without requiring crypto.randomUUID', () => {
  const real = globalThis.crypto;
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: {
      getRandomValues(bytes: Uint8Array) {
        for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 17 + 3) & 0xff;
        return bytes;
      },
    },
  });
  try {
    assert.match(newId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: real });
  }
});
