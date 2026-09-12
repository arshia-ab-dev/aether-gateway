export const byteToHex = Array.from({ length: 256 }, (_, i) => (i + 256).toString(16).slice(1));

export function validateUUID(arr) {
  return Array.from(arr).map((b) => byteToHex[b]).join("")
    .replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5").toLowerCase();
}

export async function safeClose(sock) {
  if (!sock) return;
  try {
    if ("close" in sock && typeof sock.close === "function") await sock.close();
    else {
      if (sock.writable && !sock.writable.locked) await sock.writable.abort();
      if (sock.readable && !sock.readable.locked) await sock.readable.cancel();
    }
  } catch (e) {}
}

export function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

export function randomToken(byteLength) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// Hash the password with SHA-256.
export async function hashPassword(password) {
  const msgBuffer = new TextEncoder().encode(password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
  return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}