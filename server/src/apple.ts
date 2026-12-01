import { createPublicKey, type JsonWebKeyInput } from "node:crypto";
import jwt from "jsonwebtoken";
import { config } from "./config.js";

const APPLE = "https://appleid.apple.com";

export interface AppleProfile {
  sub: string;
  /** Empty when Apple didn't include one. May be a private relay address (see isPrivateRelay). */
  email: string;
  emailVerified: boolean;
  name: string;
  /**
   * Which identifier the user signed in with: the iPhone app's bundle ID, or the web "Services ID". Apple's token
   * calls need the same one, so it's stored with the refresh token.
   */
  audience: string;
  /** Apple refresh token, kept only so the connection can be revoked when the account is deleted. */
  refreshToken?: string;
}

/** "Hide My Email" addresses: forwarded by Apple, and meaningless as a display name or username suggestion. */
export const isPrivateRelay = (email: string) => email.endsWith("@privaterelay.appleid.com");

type Jwk = JsonWebKeyInput["key"] & { kid?: string };

const KEYS_FRESH_MS = 6 * 60 * 60_000;
const KEYS_MIN_REFETCH_MS = 60_000;

async function fetchAppleKeys(): Promise<Jwk[]> {
  const res = await fetch(`${APPLE}/auth/keys`, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`Apple's signing keys returned ${res.status}`);
  return ((await res.json()) as { keys: Jwk[] }).keys;
}

/**
 * Builds the identity-token check. `fetchKeys` and `audiences` are parameters so tests can supply their own;
 * the app uses `verifyAppleIdentityToken` below.
 */
export function createAppleVerifier(fetchKeys: () => Promise<Jwk[]>, audiences: () => string[]) {
  let cache: { keys: Jwk[]; at: number } | null = null;

  async function keyFor(kid: string): Promise<Jwk> {
    const cached = cache?.keys.find((k) => k.kid === kid);
    if (cached && cache && Date.now() - cache.at < KEYS_FRESH_MS) return cached;
    // Refetch when the key is unknown or the list is old, but not more than once a minute (random key IDs can't hammer Apple).
    if (!cache || Date.now() - cache.at > KEYS_MIN_REFETCH_MS) {
      try {
        cache = { keys: await fetchKeys(), at: Date.now() };
      } catch (err) {
        if (cached) return cached; // Apple unreachable: keep trusting the key we already know
        throw err;
      }
    }
    const key = cache.keys.find((k) => k.kid === kid);
    if (!key) throw new Error("Unknown Apple signing key");
    return key;
  }

  /** Checks Apple's signature, issuer, audience and expiry. Returns the profile in the token, or throws. */
  return async function verify(identityToken: string): Promise<AppleProfile> {
    const ids = audiences();
    if (!ids.length) throw new Error("Sign in with Apple is not configured");
    const kid = jwt.decode(identityToken, { complete: true })?.header.kid;
    if (!kid) throw new Error("Apple token has no key ID");
    const publicKey = createPublicKey({ key: await keyFor(kid), format: "jwk" });
    const p = jwt.verify(identityToken, publicKey, {
      algorithms: ["RS256"],
      issuer: APPLE,
      audience: ids as [string, ...string[]],
    }) as jwt.JwtPayload;
    if (!p.sub) throw new Error("Apple token has no user ID");
    return {
      sub: p.sub,
      email: typeof p.email === "string" ? p.email.toLowerCase() : "",
      // Apple sends this as a boolean or as the string "true".
      emailVerified: p.email_verified === true || p.email_verified === "true",
      name: "",
      audience: ids.find((id) => ([] as unknown[]).concat(p.aud).includes(id))!,
    };
  };
}

/** Verifies the identity token from the iPhone's Sign in with Apple sheet, or the web sign-in. */
export const verifyAppleIdentityToken = createAppleVerifier(fetchAppleKeys, () => config.appleClientIds);

/* ------------- token exchange and revocation (needs the APPLE_* key settings) ------------- */

/** The "client secret" Apple wants for server-to-server calls: a short-lived JWT signed with our Apple key. */
function clientSecret(clientId: string): string {
  return jwt.sign({}, config.APPLE_PRIVATE_KEY!.replace(/\\n/g, "\n"), {
    algorithm: "ES256",
    keyid: config.APPLE_KEY_ID,
    issuer: config.APPLE_TEAM_ID,
    audience: APPLE,
    subject: clientId, // the bundle ID for the iPhone app, or the Services ID for the web
    expiresIn: "5m",
  });
}

async function appleForm(path: string, clientId: string, fields: Record<string, string>): Promise<Response> {
  const res = await fetch(`${APPLE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret(clientId), ...fields }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`Apple ${path} returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
}

/**
 * Trades the one-time authorization code from the sign-in for a refresh token. Best effort: returns null
 * (never throws) when revocation isn't configured or Apple declines, because signing in matters more.
 * `redirectUri` is only sent by the web sign-in, which Apple requires to match the one it issued the code for.
 */
export async function exchangeAppleAuthorizationCode(code: string, clientId: string, redirectUri?: string): Promise<string | null> {
  if (!config.appleRevocation) return null;
  try {
    const fields: Record<string, string> = { code, grant_type: "authorization_code" };
    if (redirectUri) fields.redirect_uri = redirectUri;
    const body = (await (await appleForm("/auth/token", clientId, fields)).json()) as { refresh_token?: string };
    return body.refresh_token ?? null;
  } catch (err) {
    console.warn("[apple] couldn't exchange the authorization code:", (err as Error).message);
    return null;
  }
}

/** Disconnects the app from the user's Apple ID (required when an account that used Sign in with Apple is deleted). */
export async function revokeAppleRefreshToken(refreshToken: string, clientId: string): Promise<void> {
  if (!config.appleRevocation) return;
  await appleForm("/auth/revoke", clientId, { token: refreshToken, token_type_hint: "refresh_token" });
}
