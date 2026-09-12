import { connect } from "cloudflare:sockets";
import { safeClose } from "./utils.js";

export async function fetchSourceWithProxy(targetUrl, proxyStr, timeoutMs = 5000) {
  const url = new URL(targetUrl);
  if (!proxyStr) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(targetUrl, { signal: controller.signal, headers: { "User-Agent": "Mozilla/5.0" } });
      if (!res.ok) return "";
      const reader = res.body.getReader();
      let received = 0; let chunks = [];
      while (received < 150000) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        chunks.push(value); received += value.byteLength;
      }
      reader.cancel();
      const combined = new Uint8Array(received);
      let offset = 0;
      for (const c of chunks) { combined.set(c, offset); offset += c.byteLength; }
      return new TextDecoder().decode(combined);
    } catch (e) { return ""; } finally { clearTimeout(timer); }
  }

  const [pHost, pPort] = proxyStr.trim().split(":");
  let socket;
  try {
    const targetPort = url.port ? parseInt(url.port) : (url.protocol === "https:" ? 443 : 80);
    const domBytes = new TextEncoder().encode(url.hostname);
    socket = connect({ hostname: pHost, port: parseInt(pPort) });
    await socket.opened;
    const writer = socket.writable.getWriter();
    const reader = socket.readable.getReader();

    await writer.write(new Uint8Array([0x05, 0x01, 0x00]));
    let { value: a } = await reader.read();
    if (!a || a[0] !== 0x05) throw new Error("Proxy auth failed");

    const req = new Uint8Array(4 + 1 + domBytes.length + 2);
    req.set([0x05, 0x01, 0x00, 0x03, domBytes.length], 0);
    req.set(domBytes, 5);
    new DataView(req.buffer).setUint16(5 + domBytes.length, targetPort);
    await writer.write(req);

    let { value: c } = await reader.read();
    if (!c || c[0] !== 0x05) throw new Error("Proxy connection refused");

    let activeSocket = socket, activeWriter = writer, activeReader = reader;
    if (url.protocol === "https:") {
      writer.releaseLock(); reader.releaseLock();
      activeSocket = socket.startTls({ expectedServerHostname: url.hostname });
      activeWriter = activeSocket.writable.getWriter();
      activeReader = activeSocket.readable.getReader();
    }

    const httpReq = `GET ${url.pathname}${url.search} HTTP/1.1\r\nHost: ${url.hostname}\r\nUser-Agent: Mozilla/5.0\r\nConnection: close\r\n\r\n`;
    await activeWriter.write(new TextEncoder().encode(httpReq));

    let receivedText = "";
    const start = performance.now();
    while (receivedText.length < 150000 && performance.now() - start < timeoutMs) {
      const { value, done } = await activeReader.read();
      if (done || !value) break;
      receivedText += new TextDecoder().decode(value);
    }
    return receivedText;
  } catch (err) { return ""; } finally { await safeClose(socket); }
}

export async function connectViaSocks5(host, port, addrType, rawAddr, targetPort) {
  const socket = connect({ hostname: host, port: Number(port) });
  await socket.opened;
  const writer = socket.writable.getWriter();
  const reader = socket.readable.getReader();

  await writer.write(new Uint8Array([0x05, 0x01, 0x00]));
  let { value: authResp } = await reader.read();
  if (!authResp || authResp[0] !== 0x05) throw new Error("Auth Failed");

  let req;
  if (addrType === 2) {
    req = new Uint8Array(4 + 1 + rawAddr.length + 2);
    req.set([0x05, 0x01, 0x00, 0x03, rawAddr.length], 0);
    req.set(rawAddr, 5);
    new DataView(req.buffer).setUint16(5 + rawAddr.length, targetPort);
  } else {
    let atyp = addrType === 1 ? 0x01 : 0x04;
    req = new Uint8Array(4 + rawAddr.length + 2);
    req.set([0x05, 0x01, 0x00, atyp], 0);
    req.set(rawAddr, 4);
    new DataView(req.buffer).setUint16(4 + rawAddr.length, targetPort);
  }

  await writer.write(req);
  let { value: connResp } = await reader.read();
  if (!connResp || connResp[0] !== 0x05) throw new Error("Connect Failed");

  reader.releaseLock(); writer.releaseLock();
  return socket;
}

export async function testSocksLatency(proxyStr, timeoutMs = 5000) {
  const [host, port] = proxyStr.trim().split(":");
  if (!host || !port) return { ok: false, error: "Invalid format" };
  const start = performance.now();
  let socket;
  try {
    const connPromise = (async () => {
      socket = connect({ hostname: host, port: parseInt(port) });
      await socket.opened;
      const writer = socket.writable.getWriter();
      const reader = socket.readable.getReader();

      await writer.write(new Uint8Array([0x05, 0x01, 0x00]));
      let { value: authResp } = await reader.read();
      if (!authResp || authResp[0] !== 0x05) throw new Error("Auth Failed");

      const req = new Uint8Array([0x05, 0x01, 0x00, 0x01, 1, 1, 1, 1, 0x00, 0x50]);
      await writer.write(req);
      let { value: connResp } = await reader.read();
      if (!connResp || connResp[0] !== 0x05) throw new Error("Refused");

      writer.releaseLock(); reader.releaseLock();
      return Math.round(performance.now() - start);
    })();

    const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout")), timeoutMs));
    const ms = await Promise.race([connPromise, timeoutPromise]);
    return { ok: true, latency: ms };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally { await safeClose(socket); }
}

export async function testSocksSpeed(proxyStr) {
  const [host, port] = proxyStr.trim().split(":");
  let socket;
  try {
    const speedPromise = (async () => {
      socket = connect({ hostname: host, port: parseInt(port) });
      await socket.opened;
      const writer = socket.writable.getWriter();
      const reader = socket.readable.getReader();

      await writer.write(new Uint8Array([0x05, 0x01, 0x00]));
      let { value: a } = await reader.read();
      if (!a || a[0] !== 0x05) throw new Error("Auth failed");

      const targetDomain = "speed.cloudflare.com";
      const domBytes = new TextEncoder().encode(targetDomain);
      const req = new Uint8Array(4 + 1 + domBytes.length + 2);
      req.set([0x05, 0x01, 0x00, 0x03, domBytes.length], 0);
      req.set(domBytes, 5);
      new DataView(req.buffer).setUint16(5 + domBytes.length, 80);
      await writer.write(req);

      let { value: c } = await reader.read();
      if (!c || c[0] !== 0x05) throw new Error("Connect failed");

      const httpReq = `GET /__down?bytes=524288 HTTP/1.1\r\nHost: ${targetDomain}\r\nUser-Agent: Mozilla/5.0\r\nConnection: close\r\n\r\n`;
      await writer.write(new TextEncoder().encode(httpReq));

      const startTime = performance.now();
      let totalBytes = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done || !value) break;
        totalBytes += value.byteLength;
        if (totalBytes >= 524288 || performance.now() - startTime > 5000) break;
      }

      const durationSec = (performance.now() - startTime) / 1000;
      if (totalBytes < 15000 || durationSec === 0) throw new Error("Too slow");

      const speedMbps = ((totalBytes * 8) / (1024 * 1024) / durationSec).toFixed(2);
      writer.releaseLock(); reader.releaseLock();
      return `${speedMbps} Mbps`;
    })();

    const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout")), 7000));
    const speed = await Promise.race([speedPromise, timeoutPromise]);
    return { ok: true, speed };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally { await safeClose(socket); }
}