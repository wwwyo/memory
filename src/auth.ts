const encoder = new TextEncoder();

/**
 * Checks `Authorization: Bearer <token>` in constant time.
 * Without a configured token every request is refused, so a missing secret never leaves the Worker open.
 */
export async function isAuthorized(header: string | null, expected: string | undefined): Promise<boolean> {
  if (!expected) return false;
  if (!header) return false;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!m || !m[1]) return false;
  // Hash both sides first so a length difference cannot return early.
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(m[1])),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
