import { timingSafeEqual, randomToken, hashPassword } from "../utils.js";
const SESSION_TTL_SECONDS = 86400;

function bufferToHex(buf) { return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join(""); }

async function hmacSign(secret, data) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return bufferToHex(sig);
}

async function getSigningSecret(env, config) {
  if (!env.DB) return `fallback::${config.adminPasswordHash}`;
  const res = await env.DB.prepare("SELECT value FROM settings WHERE key='SESSION_SIGNING_SECRET'").first();
  if (!res) {
    const secret = randomToken(32);
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('SESSION_SIGNING_SECRET', ?)").bind(secret).run();
    return secret;
  }
  return res.value;
}

async function rotateSigningSecret(env) {
  if (!env.DB) return `fallback::${randomToken(8)}`;
  const secret = randomToken(32);
  await env.DB.prepare("UPDATE settings SET value=? WHERE key='SESSION_SIGNING_SECRET'").bind(secret).run();
  return secret;
}

export async function invalidateAllSessions(env) { await rotateSigningSecret(env); }
export async function createSessionCookie(env, config) {
  const secret = await rotateSigningSecret(env);
  const payload = `${Date.now() + SESSION_TTL_SECONDS * 1000}`;
  return `session=${payload}.${await hmacSign(secret, payload)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}`;
}

export function clearSessionCookie() { return "session=; Path=/; Max-Age=0"; }
export async function isAuthenticated(request, env, config) {
  const match = /session=([^;]+)/.exec(request.headers.get("Cookie") || "");
  if (!match) return false;
  const [payload, sig] = match[1].split(".");
  if (!payload || !sig || Number(payload) < Date.now()) return false;
  return timingSafeEqual(sig, await hmacSign(await getSigningSecret(env, config), payload));
}

export async function checkPassword(submitted, actualHash) {
  if (!submitted) return false;
  return timingSafeEqual(await hashPassword(submitted), actualHash || "");
}