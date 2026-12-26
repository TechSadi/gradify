/**
 * The client's IP address of a connection that Express doesn't handle (a Socket.IO handshake),
 * the same as `req.ip` with `trust proxy = hops` (app.setup.ts). Each trusted proxy appends the
 * address it saw to X-Forwarded-For, so it is counted from the right: anything further left came
 * from the client and may be made up. With 0 hops the header isn't read at all.
 */
export function clientIp(
  remoteAddress: string,
  forwardedFor: string | string[] | undefined,
  hops: number,
): string {
  const header = Array.isArray(forwardedFor) ? forwardedFor.join(',') : (forwardedFor ?? '');
  const forwarded = header
    .split(',')
    .map((address) => address.trim())
    .filter((address) => address !== '')
    .reverse();
  // Nearest first: the connection itself, then each proxy's entry.
  const addresses = [remoteAddress, ...forwarded];
  return addresses[Math.min(hops, addresses.length - 1)] ?? remoteAddress;
}
