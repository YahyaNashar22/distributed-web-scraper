import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import {
  ApplicationError,
  normalizeUrl,
  type IUrlPolicy,
} from "@scraper/application";

const blocked = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["100.64.0.0", 10],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  blocked.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  blocked.addSubnet(address, prefix, "ipv6");

// BlockList applies IPv4 rules to mapped IPv6 addresses too. Blocking the whole
// ::ffff:0:0/96 range would therefore also block every ordinary IPv4 address.

export class UrlPolicy implements IUrlPolicy {
  constructor(private readonly _localHosts: string[] = []) {}

  async assertAllowed(input: string, allowedHostname: string): Promise<void> {
    const url = new URL(normalizeUrl(input));
    if (url.hostname !== allowedHostname)
      throw new ApplicationError(
        "FORBIDDEN",
        "URL is outside the approved hostname",
      );
    if (this._localHosts.includes(url.hostname)) return;
    if (url.port && !["80", "443"].includes(url.port))
      throw new ApplicationError(
        "FORBIDDEN",
        "Nonstandard ports require explicit local approval",
      );
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    const addresses = isIP(hostname)
      ? [{ address: hostname }]
      : await lookup(hostname, { all: true });
    if (
      !addresses.length ||
      addresses.some(({ address }) =>
        blocked.check(address, isIP(address) === 6 ? "ipv6" : "ipv4"),
      )
    ) {
      throw new ApplicationError(
        "FORBIDDEN",
        "Private and reserved addresses are not crawl targets",
      );
    }
  }
}
