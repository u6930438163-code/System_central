import test from 'node:test';
import assert from 'node:assert/strict';
import { createVpnIngress } from './vpnIngress';

const exit = '192.0.2.10';
const peer = (remoteAddress?: string, headers = {}) => ({ socket: { remoteAddress }, headers });

test('requires a valid dedicated address and an admin token configuration', () => {
  for (const ip of [undefined, '', '*', '127.0.0.1', '::1', '0.0.0.0', '::', '192.0.2.0/24']) {
    assert.equal(createVpnIngress(ip, true)(peer(ip)), false);
  }
  assert.equal(createVpnIngress(exit, false)(peer(exit)), false);
});

test('accepts only the direct configured peer across IP representations', () => {
  const allow = createVpnIngress(exit, true);
  assert.equal(allow(peer(exit)), true);
  assert.equal(allow(peer('::ffff:' + exit)), true);
  assert.equal(allow(peer('192.0.2.11')), false);
  assert.equal(allow(peer()), false);
  assert.equal(createVpnIngress('2001:db8::1', true)(peer('2001:db8:0:0::1')), true);
  for (const key of ['forwarded', 'x-forwarded-for', 'x-real-ip', 'x-forwarded-host']) {
    assert.equal(allow(peer(exit, { [key]: exit })), false);
  }
});
