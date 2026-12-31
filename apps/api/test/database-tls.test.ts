import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { databaseConnectionOptions } from '../src/db/pool.js';

const safe = 'postgresql://example:password@db.example.test:5432/database';
test('strict TLS supplies a bundled CA and requires certificate verification', () => {
  const options = databaseConnectionOptions(safe, 'supabase-verify-full');
  assert.equal(options.connectionString, safe);
  assert.ok(options.ssl && typeof options.ssl === 'object');
  assert.equal(options.ssl.rejectUnauthorized, true);
  assert.match(String(options.ssl.ca), /BEGIN CERTIFICATE/);
  assert.equal(options.ssl.checkServerIdentity, undefined);
});
test('strict TLS rejects URL parameters that could override TLS or server identity', () => {
  for (const param of ['sslmode=no-verify', 'ssl=0', 'sslrootcert=x', 'sslcert=x', 'sslkey=x', 'uselibpqcompat=true', 'host=elsewhere', 'hostaddr=127.0.0.1', 'SSLMODE=no-verify']) {
    assert.throws(() => databaseConnectionOptions(`${safe}?${param}`, 'supabase-verify-full'), /conflicting/);
  }
  assert.throws(() => databaseConnectionOptions('not a url', 'supabase-verify-full'), /Invalid DATABASE_URL/);
});
test('default TLS mode preserves legacy connection configuration', () => {
  const url = `${safe}?sslmode=no-verify`;
  assert.deepEqual(databaseConnectionOptions(url, 'default'), { connectionString: url });
});
