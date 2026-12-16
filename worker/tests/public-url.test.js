import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPublicUrl, isPrivateIp } from '../public-url.js';

test('blocks private, reserved and mapped addresses', () => {
  for (const address of ['10.0.0.1', '127.0.0.1', '172.16.0.1', '172.31.255.255', '169.254.169.254',
    '192.168.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:172.16.0.1',
    '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '64:ff9b::a9fe:a9fe', 'not-an-ip']) {
    assert.equal(isPrivateIp(address), true, address);
  }
});

test('allows public addresses', () => {
  for (const address of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
    assert.equal(isPrivateIp(address), false, address);
  }
});

test('checks bracketed IPv6 literals without DNS lookup', async () => {
  for (const url of ['http://[::1]/', 'http://[::ffff:a9fe:a9fe]/', 'http://[fd00::1]:8080/']) {
    await assert.rejects(assertPublicUrl(url), /Public address required/, url);
  }
  assert.equal((await assertPublicUrl('http://[2606:4700:4700::1111]/')).hostname, '[2606:4700:4700::1111]');
});
