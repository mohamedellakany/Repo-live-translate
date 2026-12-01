import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import jwt from "jsonwebtoken";

process.env.DATABASE_URL ??= "postgresql://localhost:54329/unused"; // config needs one; this test never connects
// A stand-in for the "Sign in with Apple" key from the Apple Developer site (pasted into .env with \n for line breaks).
const appleKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
process.env.APPLE_TEAM_ID = "TEAM123456";
process.env.APPLE_KEY_ID = "KEY1234567";
process.env.APPLE_PRIVATE_KEY = appleKey.privateKey.export({ type: "pkcs8", format: "pem" }).toString().trim().replace(/\n/g, "\\n");
const { createAppleVerifier, exchangeAppleAuthorizationCode, isPrivateRelay, revokeAppleRefreshToken } = await import("../src/apple.js");

const AUD = "com.example.app";
const ISS = "https://appleid.apple.com";
const rsa = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
const apple = rsa();
const publicJwk = (k: ReturnType<typeof rsa>, kid: string) => ({ ...k.publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" });

const sign = (claims: Record<string, unknown> = {}, key = apple.privateKey, kid = "k1") =>
  jwt.sign({ iss: ISS, aud: AUD, sub: "001.abc", exp: Math.floor(Date.now() / 1000) + 600, ...claims }, key, { algorithm: "RS256", keyid: kid });

function verifier(audiences = [AUD]) {
  const calls = { keys: 0 };
  const verify = createAppleVerifier(
    async () => {
      calls.keys++;
      return [publicJwk(apple, "k1")];
    },
    () => audiences,
  );
  return { verify, calls };
}

test("a genuine Apple token gives the user ID and email", async () => {
  const { verify } = verifier();
  assert.deepEqual(await verify(sign({ email: "Person@Example.com", email_verified: "true" })), {
    sub: "001.abc",
    email: "person@example.com",
    emailVerified: true,
    name: "",
    audience: AUD,
  });
  // Apple sometimes sends the flag as a real boolean, and sometimes leaves the email out.
  assert.equal((await verify(sign({ email: "a@b.co", email_verified: true }))).emailVerified, true);
  const bare = await verify(sign());
  assert.equal(bare.email, "");
  assert.equal(bare.emailVerified, false);
});

test("the web's Services ID is accepted, and the audience says which identifier the user signed in with", async () => {
  const { verify } = verifier([AUD, "com.example.web"]);
  assert.equal((await verify(sign({ aud: "com.example.web" }))).audience, "com.example.web");
  assert.equal((await verify(sign({ aud: AUD }))).audience, AUD);
});

test("tokens that don't come from Apple for this app are rejected", async () => {
  const { verify } = verifier();
  await assert.rejects(verify(sign({ aud: "com.someone.else" })), /audience/);
  await assert.rejects(verify(sign({ iss: "https://evil.example" })), /issuer/);
  await assert.rejects(verify(sign({ exp: Math.floor(Date.now() / 1000) - 60 })), /expired/);
  await assert.rejects(verify(sign({}, rsa().privateKey)), /signature/); // someone else's key under Apple's key ID
  await assert.rejects(verify(sign({}, apple.privateKey, "unknown-kid")), /Unknown Apple signing key/);
  await assert.rejects(verify("not-a-token"), /./);
});

test("a token can't be forged by signing with a shared secret instead of Apple's key", async () => {
  const { verify } = verifier();
  const forged = jwt.sign({ iss: ISS, aud: AUD, sub: "001.abc" }, "secret", { algorithm: "HS256", keyid: "k1", expiresIn: "10m" });
  await assert.rejects(verify(forged), /algorithm/);
});

test("Apple's keys are fetched once and reused", async () => {
  const { verify, calls } = verifier();
  await verify(sign());
  await verify(sign());
  await assert.rejects(verify(sign({}, apple.privateKey, "other"))); // an unknown key ID doesn't hit Apple again right away
  assert.equal(calls.keys, 1);
});

test("without an Apple identifier configured, nothing is accepted", async () => {
  await assert.rejects(verifier([]).verify(sign()), /not configured/);
});

/** Replaces fetch for one block, recording what the code sent to Apple. */
async function withAppleReplying(status: number, body: unknown, run: () => Promise<void>) {
  const sent: { url: string; form: URLSearchParams }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    sent.push({ url, form: new URLSearchParams(String(init?.body)) });
    return Response.json(body, { status });
  }) as unknown as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = realFetch;
  }
  return sent;
}

test("the refresh token is obtained and revoked with a client secret signed by our Apple key", async () => {
  const APP = "com.ellakany.livetranslate";
  const sent = await withAppleReplying(200, { refresh_token: "r-123" }, async () => {
    assert.equal(await exchangeAppleAuthorizationCode("code-1", APP), "r-123");
    await revokeAppleRefreshToken("r-123", APP);
  });
  const [exchange, revoke] = sent;
  assert.equal(exchange.url, "https://appleid.apple.com/auth/token");
  assert.equal(exchange.form.get("grant_type"), "authorization_code");
  assert.equal(exchange.form.get("code"), "code-1");
  assert.equal(exchange.form.get("client_id"), APP);
  assert.equal(exchange.form.get("redirect_uri"), null); // the iPhone sheet doesn't use one
  assert.equal(revoke.url, "https://appleid.apple.com/auth/revoke");
  assert.equal(revoke.form.get("token"), "r-123");
  assert.equal(revoke.form.get("token_type_hint"), "refresh_token");
  assert.equal(revoke.form.get("client_id"), APP);

  // Apple checks this secret with the public half of the key: team as issuer, the app as subject, Apple as audience.
  const secret = jwt.verify(exchange.form.get("client_secret")!, appleKey.publicKey, { algorithms: ["ES256"], complete: true });
  assert.equal(secret.header.kid, "KEY1234567");
  const claims = secret.payload as jwt.JwtPayload;
  assert.equal(claims.iss, "TEAM123456");
  assert.equal(claims.sub, APP);
  assert.equal(claims.aud, "https://appleid.apple.com");
  assert.ok(claims.exp! - claims.iat! <= 300);
});

test("web sign-ins exchange and revoke with their own Services ID and redirect URI", async () => {
  const WEB = "com.lisancast.web";
  const sent = await withAppleReplying(200, { refresh_token: "r-web" }, async () => {
    assert.equal(await exchangeAppleAuthorizationCode("code-web", WEB, "https://app.lisancast.com"), "r-web");
    await revokeAppleRefreshToken("r-web", WEB);
  });
  const [exchange, revoke] = sent;
  assert.equal(exchange.form.get("client_id"), WEB);
  assert.equal(exchange.form.get("redirect_uri"), "https://app.lisancast.com");
  assert.equal(revoke.form.get("client_id"), WEB);
  // The secret names the Services ID as its subject, as Apple requires for that identifier.
  const secret = jwt.verify(exchange.form.get("client_secret")!, appleKey.publicKey, { algorithms: ["ES256"] }) as jwt.JwtPayload;
  assert.equal(secret.sub, WEB);
});

test("if Apple declines, signing in carries on, but a failed revoke is reported", async () => {
  await withAppleReplying(400, { error: "invalid_grant" }, async () => {
    assert.equal(await exchangeAppleAuthorizationCode("used-code", "com.ellakany.livetranslate"), null); // never throws
    await assert.rejects(revokeAppleRefreshToken("r-123", "com.ellakany.livetranslate"), /400/);
  });
});

test("private relay addresses are recognised", () => {
  assert.equal(isPrivateRelay("abc123@privaterelay.appleid.com"), true);
  assert.equal(isPrivateRelay("person@example.com"), false);
});
