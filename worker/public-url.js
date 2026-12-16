import dns from 'node:dns/promises';
import net from 'node:net';

// 공인 인터넷이 아닌 대역. IPv4-mapped IPv6(::ffff:a.b.c.d, 16진 표기 포함)는 BlockList가 IPv4 규칙으로 판정한다.
const blocked = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blocked.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [
  ['::', 96],          // 미지정·루프백·IPv4-compatible
  ['64:ff9b::', 96],   // NAT64 (내부 IPv4로 변환될 수 있음)
  ['64:ff9b:1::', 48],
  ['100::', 64],       // discard
  ['2001:db8::', 32],  // 문서용
  ['2002::', 16],      // 6to4 (내부 IPv4를 담을 수 있음)
  ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
]) blocked.addSubnet(address, prefix, 'ipv6');

export function isPrivateIp(address) {
  const family = net.isIP(address);
  if (!family) return true;   // 판별할 수 없는 주소는 차단한다.
  return blocked.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

export async function assertPublicUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) throw new Error('상품 URL이 올바르지 않습니다.');
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('HTTP 또는 HTTPS 상품 URL만 사용할 수 있습니다.');
  const addresses = await resolvePublicHost(url.hostname);
  if (!addresses.length || addresses.some(({ address }) => isPrivateIp(address))) throw new Error('내부 네트워크 주소는 사용할 수 없습니다.');
  return url;
}


export async function resolvePublicHost(host) {
  // URL.hostname은 IPv6 주소를 [::1] 형태로 준다. 대괄호를 벗기고, IP 주소는 DNS 조회 없이 바로 판정한다.
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  const family = net.isIP(bare);
  const addresses = family ? [{ address: bare, family }] : await dns.lookup(bare, { all: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateIp(address))) throw new Error('Public address required');
  return addresses;
}
