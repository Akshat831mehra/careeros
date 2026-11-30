import { createHash } from "node:crypto";
import { isIP } from "node:net";

export type ClientIdentity = {
  ip: string;
  source: "trusted-header" | "trusted-forwarded-for" | "untrusted-fallback";
  trusted: boolean;
};

type IpVersion = 4 | 6;

type IpNetwork = {
  bytes: Uint8Array;
  prefix: number;
  version: IpVersion;
};

/**
 * Normalize an IP literal without trusting where it came from.
 * IPv4-mapped IPv6 addresses are folded to IPv4, IPv6 zones/ports are removed,
 * and IPv6 text is canonicalized by the URL parser.
 */
export function normalizeIpAddress(value: string | null | undefined): string | null {
  if (!value) return null;

  let candidate = value.trim();
  if (!candidate) return null;

  if (candidate.startsWith("[")) {
    const close = candidate.indexOf("]");
    if (close === -1) return null;
    candidate = candidate.slice(1, close);
  }

  const zone = candidate.indexOf("%");
  if (zone >= 0) candidate = candidate.slice(0, zone);

  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(candidate);
  if (mapped && isIP(mapped[1]) === 4) return mapped[1];

  const version = isIP(candidate);
  if (version === 4) return candidate;
  if (version === 6) {
    try {
      return new URL(`http://[${candidate}]/`).hostname.replace(/^\[|\]$/g, "");
    } catch {
      return candidate.toLowerCase();
    }
  }
  return null;
}

export function parseForwardedFor(value: string | null | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((entry) => normalizeIpAddress(entry))
    .filter((entry): entry is string => entry !== null);
}

function ipv4ToBytes(ip: string): Uint8Array | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const bytes = new Uint8Array(4);
  for (let index = 0; index < parts.length; index += 1) {
    const value = Number(parts[index]);
    if (!Number.isInteger(value) || value < 0 || value > 255) return null;
    bytes[index] = value;
  }
  return bytes;
}

function ipv6ToBytes(ip: string): Uint8Array | null {
  const canonical = normalizeIpAddress(ip);
  if (!canonical || isIP(canonical) !== 6) return null;

  const halves = canonical.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;

  const groups = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (groups.length !== 8) return null;

  const bytes = new Uint8Array(16);
  for (let index = 0; index < groups.length; index += 1) {
    const value = Number.parseInt(groups[index], 16);
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) return null;
    bytes[index * 2] = value >> 8;
    bytes[index * 2 + 1] = value & 0xff;
  }
  return bytes;
}

function ipToBytes(ip: string): { bytes: Uint8Array; version: IpVersion } | null {
  const normalized = normalizeIpAddress(ip);
  if (!normalized) return null;
  const version = isIP(normalized) as IpVersion | 0;
  if (!version) return null;
  const bytes = version === 4 ? ipv4ToBytes(normalized) : ipv6ToBytes(normalized);
  return bytes ? { bytes, version } : null;
}

export function parseIpNetwork(value: string): IpNetwork | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const [address, prefixRaw] = trimmed.split("/");
  const parsed = ipToBytes(address);
  if (!parsed) return null;

  const maxPrefix = parsed.version === 4 ? 32 : 128;
  const prefix = prefixRaw === undefined ? maxPrefix : Number(prefixRaw);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > maxPrefix) return null;

  return { bytes: parsed.bytes, prefix, version: parsed.version };
}

export function ipMatchesNetwork(ip: string, network: IpNetwork): boolean {
  const parsed = ipToBytes(ip);
  if (!parsed || parsed.version !== network.version || parsed.bytes.length !== network.bytes.length) {
    return false;
  }

  let remainingBits = network.prefix;
  for (let index = 0; index < network.bytes.length && remainingBits > 0; index += 1) {
    const mask = remainingBits >= 8 ? 0xff : (0xff << (8 - remainingBits)) & 0xff;
    if ((parsed.bytes[index] & mask) !== (network.bytes[index] & mask)) return false;
    remainingBits -= 8;
  }
  return true;
}

function trustedProxyNetworks(): IpNetwork[] {
  return (process.env.TRUSTED_PROXY_CIDRS ?? "")
    .split(",")
    .map((entry) => parseIpNetwork(entry))
    .filter((entry): entry is IpNetwork => entry !== null);
}

function trustedProxyHops(): number {
  const parsed = Number.parseInt(process.env.TRUST_PROXY_HOPS ?? "1", 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 1;
}

function configuredTrustedHeader(): string | null {
  const header = process.env.TRUSTED_IP_HEADER?.trim().toLowerCase();
  return header && /^[a-z0-9-]+$/.test(header) ? header : null;
}

function untrustedFallback(headers: Headers): ClientIdentity {
  const fingerprint = [
    headers.get("user-agent"),
    headers.get("accept-language"),
    headers.get("sec-ch-ua"),
    headers.get("host"),
    headers.get("x-forwarded-for"),
    headers.get("x-real-ip"),
    headers.get("cf-connecting-ip"),
    headers.get("x-vercel-forwarded-for"),
    headers.get("fly-client-ip"),
  ]
    .filter(Boolean)
    .join("|");

  const hash = createHash("sha256").update(fingerprint).digest("hex");
  return { ip: `untrusted:${hash}`, source: "untrusted-fallback", trusted: false };
}

/**
 * Resolve the client identity. Forwarded headers are only trusted when the
 * deployment explicitly names either a trusted edge header or trusted proxy
 * CIDRs; a raw, client-supplied X-Forwarded-For is never accepted blindly.
 */
export function resolveClientIp(headers: Headers): ClientIdentity {
  const trustedHeader = configuredTrustedHeader();
  if (trustedHeader) {
    const candidate = normalizeIpAddress(headers.get(trustedHeader));
    if (candidate) {
      return { ip: candidate, source: "trusted-header", trusted: true };
    }
  }

  if (process.env.TRUST_PROXY === "true") {
    const networks = trustedProxyNetworks();
    const hops = trustedProxyHops();
    const forwarded = parseForwardedFor(headers.get("x-forwarded-for"));

    if (networks.length > 0 && forwarded.length > hops) {
      const lastHop = forwarded[forwarded.length - 1];
      const lastHopIsTrusted = networks.some((network) => ipMatchesNetwork(lastHop, network));
      const candidate = forwarded[forwarded.length - 1 - hops];
      if (lastHopIsTrusted && candidate) {
        return { ip: candidate, source: "trusted-forwarded-for", trusted: true };
      }
    }
  }

  return untrustedFallback(headers);
}
