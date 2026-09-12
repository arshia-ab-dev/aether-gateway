import { connect } from "cloudflare:sockets";
import { safeClose, validateUUID } from "../utils.js";
import { connectViaSocks5 } from "../socks5.js";

// Internal DNS resolution helper to avoid Cloudflare throttling during batch tests.
async function resolveDNS(domain, dohUrl) {
  if (/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(domain) || domain.includes(':')) return domain;
  try {
    const url = new URL(dohUrl || "https://cloudflare-dns.com/dns-query");
    url.searchParams.set("name", domain);
    url.searchParams.set("type", "A");
    const res = await fetch(url.toString(), { headers: { accept: "application/dns-json" } });
    const json = await res.json();
    if (json.Answer && json.Answer.length > 0) return json.Answer[0].data;
  } catch (e) {}
  return domain;
}

export async function handleWebSocket(request, env, config, ctx) {
  const url = new URL(request.url);
  let targetProxy = url.searchParams.get("proxy");
  if (!targetProxy) {
    const decodedPath = decodeURIComponent(url.pathname + url.search);
    const match = decodedPath.match(/[?&]proxy=([^&?#]+)/i);
    if (match) targetProxy = match[1];
  }

  if (targetProxy && config.enableWhitelist !== false) {
    const isWhitelisted = config.proxyList.some(p => (typeof p === 'object' && p !== null ? p.ip : p) === targetProxy);
    if (!isWhitelisted) return new Response("Unauthorized Proxy Target", { status: 403 });
  }

  const [client, webSocket] = Object.values(new WebSocketPair());
  webSocket.accept();
  webSocket.binaryType = "arraybuffer";
  webSocket.send(new Uint8Array([0, 0]));

  let isFirst = true;
  let tcpWriter, tcpSocket;
  let tx = 0, rx = 0;
  let currentUser = null;

  async function processChunk(buf) {
    if (!buf || buf.byteLength < 24) { webSocket.close(); return; }

    const clientUUID = validateUUID(new Uint8Array(buf.slice(1, 17)));
    currentUser = config.users.find(u => u.uuid.toLowerCase() === clientUUID);
    
    if (!currentUser || !currentUser.isEnabled) { webSocket.close(); return; }
    if (currentUser.expireDate && new Date(currentUser.expireDate).getTime() < Date.now()) { webSocket.close(); return; }
    if (currentUser.quotaGB > 0 && currentUser.usedBytes >= (currentUser.quotaGB * 1073741824)) { webSocket.close(); return; }

    const optLen = new Uint8Array(buf)[17];
    const cmd = new Uint8Array(buf)[18 + optLen]; 
    const portIdx = 19 + optLen; 
    
    if (portIdx + 2 > buf.byteLength) { webSocket.close(); return; }

    const targetPort = new DataView(buf.slice(portIdx, portIdx + 2)).getUint16(0);
    const addrType = new Uint8Array(buf.slice(portIdx + 2, portIdx + 3))[0];

    let addrLen = 0, addrIndex = portIdx + 3, targetAddrStr = "";
    if (addrType === 1) { addrLen = 4; targetAddrStr = new Uint8Array(buf.slice(addrIndex, addrIndex + addrLen)).join("."); }
    else if (addrType === 2) { addrLen = new Uint8Array(buf.slice(addrIndex, addrIndex + 1))[0]; addrIndex += 1; targetAddrStr = new TextDecoder().decode(buf.slice(addrIndex, addrIndex + addrLen)); }
    else if (addrType === 3) { addrLen = 16; const dv = new DataView(buf.slice(addrIndex, addrIndex + addrLen)); targetAddrStr = Array.from({ length: 8 }, (_, i) => dv.getUint16(i * 2).toString(16)).join(":"); }

    const rawAddrBytes = new Uint8Array(buf.slice(addrIndex, addrIndex + addrLen));
    const payload = buf.slice(addrIndex + addrLen);
    tx += payload.byteLength;

    if (cmd === 2) {
      if (targetPort === 53 && config.enableUdpDoh !== false) {
        try {
          const udpLen = new DataView(payload.slice(0, 2)).getUint16(0);
          const dnsPayload = payload.slice(2, 2 + udpLen);
          const res = await fetch(config.dohUrl || 'https://cloudflare-dns.com/dns-query', {
            method: 'POST', headers: { 'Content-Type': 'application/dns-message', 'Accept': 'application/dns-message' }, body: dnsPayload
          });
          if (res.ok) {
            const resBuf = await res.arrayBuffer();
            rx += resBuf.byteLength;
            const outBuf = new Uint8Array(2 + resBuf.byteLength);
            new DataView(outBuf.buffer).setUint16(0, resBuf.byteLength);
            outBuf.set(new Uint8Array(resBuf), 2);
            if (webSocket.readyState === 1) webSocket.send(outBuf);
          }
        } catch (e) {}
      }
      return;
    }

    try {
      if (targetProxy) {
        const [proxyHost, proxyPort] = targetProxy.split(":");
        tcpSocket = await connectViaSocks5(proxyHost, proxyPort, addrType, rawAddrBytes, targetPort);
      } else {
        const resolvedTarget = await resolveDNS(targetAddrStr, config.dohUrl);
        tcpSocket = connect({ hostname: resolvedTarget, port: targetPort });
        await tcpSocket.opened;
      }
      tcpWriter = tcpSocket.writable.getWriter();
      if (payload?.byteLength > 0) await tcpWriter.write(payload);

      tcpSocket.readable.pipeThrough(new TransformStream({
        transform(chunk, controller) { rx += chunk.byteLength; controller.enqueue(chunk); }
      })).pipeTo(new WritableStream({
        write(chunk) { if (webSocket.readyState === 1) webSocket.send(chunk); },
        close() { webSocket.close(); },
        abort() { webSocket.close(); }
      })).catch(() => webSocket.close());
    } catch (err) { webSocket.close(); }
  }

  webSocket.addEventListener("message", async (event) => {
    tx += event.data.byteLength;
    try {
      if (isFirst) { isFirst = false; await processChunk(event.data); }
      else if (tcpWriter) await tcpWriter.write(event.data);
    } catch (e) { await safeClose(tcpSocket); webSocket.close(); }
  });

  webSocket.addEventListener("close", async () => {
    if (tcpWriter) try { tcpWriter.close(); } catch (e) {}
    await safeClose(tcpSocket);
    const totalBytes = tx + rx;
    if (totalBytes > 0 && currentUser && ctx && config.enableTrafficTracking !== false) {
      ctx.waitUntil(
        env.DB.prepare("UPDATE users SET usedBytes = usedBytes + ? WHERE uuid = ?")
          .bind(totalBytes, currentUser.uuid)
          .run()
          .catch(() => {})
      );
    }
  });

  return new Response(null, { status: 101, webSocket: client });
}