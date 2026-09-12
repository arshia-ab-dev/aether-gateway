import { renderSubscriptionPage } from "./ui.js";

function parseNum(str, isFloat = false) {
  if (!str || str === 'Untested' || str === '...' || str === 'Fail') return null;
  const match = str.match(isFloat ? /([\d.]+)/ : /(\d+)/);
  return match ? (isFloat ? parseFloat(match[1]) : parseInt(match[1])) : null;
}

function getFlag(code) {
  if (!code) return '🌍';
  return code.toUpperCase().replace(/./g, char => String.fromCodePoint(char.charCodeAt(0) + 127397));
}

function formatConfigName(formatStr, proxy, cleanItem, port, user) {
  const pId = proxy.id || '';
  const pIp = typeof proxy === 'object' && proxy !== null ? proxy.ip : proxy;
  const pTag = proxy.tag || '';
  const pTagOrIp = pTag ? pTag : pIp;
  const cIp = cleanItem.addr;
  const cTag = cleanItem.label !== cleanItem.addr ? cleanItem.label : '';
  const cTagOrIp = cleanItem.label;
  const countryCode = proxy.countryCode || '';
  const flag = getFlag(countryCode);
  const countryTag = countryCode ? `[${countryCode}]` : '';
  const ping = proxy.latency || 'Untested';
  const speed = proxy.speed || 'Untested';

  return formatStr
    .replace(/{id}/g, pId)
    .replace(/{proxyIp}/g, pIp)
    .replace(/{proxyPort}/g, pIp.split(':')[1] || '')
    .replace(/{proxyTag}/g, pTag)
    .replace(/{proxyTagOrIp}/g, pTagOrIp)
    .replace(/{cleanIp}/g, cIp)
    .replace(/{cleanIpTag}/g, cTag)
    .replace(/{cleanIpTagOrIp}/g, cTagOrIp)
    .replace(/{port}/g, port)
    .replace(/{username}/g, user.name)
    .replace(/{countryCode}/g, countryCode)
    .replace(/{flag}/g, flag)
    .replace(/{countryTag}/g, countryTag)
    .replace(/{ping}/g, ping)
    .replace(/{speed}/g, speed);
}

export function handleMultiSubscription(request, config) {
  const url = new URL(request.url);
  const host = request.headers.get("Host");
  const targetUuid = url.searchParams.get("user");
  const user = config.users.find((u) => u.uuid === targetUuid);

  if (!user) return new Response("User not found.", { status: 404 });

  const acceptHeader = (request.headers.get("Accept") || "").toLowerCase();
  const userAgent = (request.headers.get("User-Agent") || "").toLowerCase();
  
  const isClientUA = userAgent.includes("clash") || userAgent.includes("mihomo") ||
                     userAgent.includes("sing-box") || userAgent.includes("v2ray") ||
                     userAgent.includes("shadowrocket") || userAgent.includes("nekobox") ||
                     userAgent.includes("streisand") || userAgent.includes("flclash");
  
  const isBrowser = acceptHeader.includes("text/html") && !isClientUA;
  const formatParam = url.searchParams.get("format");
  const strictMode = config.strictSubFormat === true || config.strictSubFormat === "true";

  if (isBrowser && (!formatParam || !strictMode)) {
    const clientIp = request.headers.get("CF-Connecting-IP") || "127.0.0.1";
    return new Response(renderSubscriptionPage(user, config, host, clientIp), {
      headers: { "Content-Type": "text/html; charset=utf-8" }
    });
  }

  const format = formatParam || (userAgent.includes("clash") || userAgent.includes("mihomo")
    ? "clash"
    : userAgent.includes("sing-box")
    ? "singbox"
    : "base64");

  const usedGB = ((user.usedBytes || 0) / 1073741824).toFixed(2);
  const totalGB = user.quotaGB > 0 ? `${user.quotaGB} GB` : "Unlimited";
  const isExpired = user.expireDate && new Date(user.expireDate).getTime() < Date.now();
  const isOverQuota = user.quotaGB > 0 && (user.usedBytes || 0) >= user.quotaGB * 1073741824;
  const isBlocked = !user.isEnabled || isExpired || isOverQuota;

  const downloadBytes = user.usedBytes || 0;
  const totalBytes = user.quotaGB > 0 ? Math.round(user.quotaGB * 1073741824) : 0;
  const expireEpoch = user.expireDate ? Math.floor(new Date(user.expireDate).getTime() / 1000) : 0;

  const headers = {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate",
    "Profile-Update-Interval": "24",
    "Subscription-Userinfo": `upload=0; download=${downloadBytes}; total=${totalBytes}; expire=${expireEpoch}`
  };

  let statusInfo1 = "";
  let statusInfo2 = "";

  if (!user.isEnabled) {
    statusInfo1 = "🚫 Account Disabled by Admin";
    statusInfo2 = "⚠️ Contact administrator for renewal";
  } else if (isOverQuota) {
    statusInfo1 = "🚫 Traffic Quota Exceeded";
    statusInfo2 = `📊 Used: ${usedGB} GB of ${totalGB}`;
  } else if (isExpired) {
    statusInfo1 = "🚫 Subscription Expired";
    statusInfo2 = `⏳ Expired on: ${user.expireDate}`;
  } else {
    statusInfo1 = `📊 Quota: ${usedGB} GB / ${totalGB}`;
    statusInfo2 = user.expireDate ? `⏳ Expiry: ${user.expireDate}` : "⏳ Expiry: Unlimited";
  }

  const dummyLinks = [
    `vless://00000000-0000-0000-0000-000000000000@127.0.0.1:443?encryption=none&security=none&type=tcp#${encodeURIComponent(statusInfo1)}`,
    `vless://00000000-0000-0000-0000-000000000000@127.0.0.1:443?encryption=none&security=none&type=tcp#${encodeURIComponent(statusInfo2)}`
  ];

  if (isBlocked) {
    if (format === "clash") {
      headers["Content-Type"] = "text/yaml; charset=utf-8";
      return new Response(buildBlockedClash(statusInfo1, statusInfo2), { headers });
    }
    if (format === "singbox") {
      headers["Content-Type"] = "application/json; charset=utf-8";
      return new Response(buildBlockedSingbox(statusInfo1, statusInfo2), { headers });
    }
    return new Response(format === "raw" ? dummyLinks.join("\n") : btoa(unescape(encodeURIComponent(dummyLinks.join("\n")))), { status: 200, headers });
  }

  const maxPing = parseInt(url.searchParams.get("maxPing")) || 0;
  const incUntestedPing = url.searchParams.get("incUntestedPing") === "true";
  const minSpeed = parseFloat(url.searchParams.get("minSpeed")) || 0;
  const incUntestedSpeed = url.searchParams.get("incUntestedSpeed") === "true";
  const maxConfigs = parseInt(url.searchParams.get("maxConfigs")) || 0;
  const sortMode = url.searchParams.get("sort") || "default";
  
  const filterPorts = (url.searchParams.get("ports") || "").split(",").map(p => p.trim()).filter(Boolean);
  const filterHosts = (url.searchParams.get("hosts") || "").split(",").map(h => h.trim().toLowerCase()).filter(Boolean);

  const rawCleanLines = (config.cleanHosts || "").split("\n").map(l => l.trim()).filter(Boolean);
  let cleanItems = [];
  rawCleanLines.forEach(line => {
    const [addr, comment] = line.split("#").map(s => s.trim());
    if (!addr) return;
    cleanItems.push({ addr, label: comment || addr });
  });
  if (cleanItems.length === 0) cleanItems.push({ addr: host, label: "Auto" });

  if (filterHosts.length > 0) {
    cleanItems = cleanItems.filter(item => filterHosts.includes(item.addr.toLowerCase()) || filterHosts.includes(item.label.toLowerCase()));
    if (cleanItems.length === 0) cleanItems.push({ addr: host, label: "Auto" });
  }

  let cleanPorts = (config.cleanPorts || "443").split(",").map((p) => p.trim()).filter(Boolean);
  if (cleanPorts.length === 0) cleanPorts.push("443");
  if (filterPorts.length > 0) {
    cleanPorts = cleanPorts.filter(p => filterPorts.includes(p));
    if (cleanPorts.length === 0) cleanPorts.push("443");
  }

  let filteredProxies = config.proxyList.filter(p => {
    const pVal = parseNum(p.latency, false);
    const sVal = parseNum(p.speed, true);
    if (maxPing > 0) {
      if (pVal === null) { if (!incUntestedPing) return false; }
      else if (pVal <= 0 || pVal > maxPing) return false;
    }
    if (minSpeed > 0) {
      if (sVal === null) { if (!incUntestedSpeed) return false; }
      else if (sVal <= 0 || sVal < minSpeed) return false;
    }
    return true;
  });

  if (sortMode === "latency") {
    filteredProxies.sort((a, b) => {
      const pa = parseNum(a.latency, false); const pb = parseNum(b.latency, false);
      const rank = (val, raw) => {
        if (val !== null && val > 0) return { group: 1, val };
        if (!raw || raw === 'Untested' || raw === '...') return { group: 2, val: 0 };
        return { group: 3, val: 999999 };
      };
      const ra = rank(pa, a.latency), rb = rank(pb, b.latency);
      if (ra.group !== rb.group) return ra.group - rb.group;
      return ra.val - rb.val;
    });
  } else if (sortMode === "speed") {
    filteredProxies.sort((a, b) => {
      const sa = parseNum(a.speed, true); const sb = parseNum(b.speed, true);
      const rank = (val, raw) => {
        if (val !== null && val > 0) return { group: 1, val };
        if (!raw || raw === 'Untested' || raw === '...') return { group: 2, val: 0 };
        return { group: 3, val: -1 };
      };
      const ra = rank(sa, a.speed), rb = rank(sb, b.speed);
      if (ra.group !== rb.group) return ra.group - rb.group;
      return rb.val - ra.val;
    });
  }

  const fp = config.fingerprint || "chrome";
  const nameFormat = config.configNameFormat || "SOCKS5 [{id}] {proxyTagOrIp} {countryTag} - {cleanIpTagOrIp}:{port} | {username}";

  if (format === "clash") {
    headers["Content-Type"] = "text/yaml; charset=utf-8";
    headers["Content-Disposition"] = `inline; filename=clash_${user.name}.yaml`;
    return new Response(buildClashMetaYaml(config, user, host, cleanItems, cleanPorts, fp, statusInfo1, statusInfo2, filteredProxies, maxConfigs, nameFormat), { headers });
  }

  if (format === "singbox") {
    headers["Content-Type"] = "application/json; charset=utf-8";
    headers["Content-Disposition"] = `inline; filename=singbox_${user.name}.json`;
    return new Response(buildSingboxJson(config, user, host, cleanItems, cleanPorts, fp, statusInfo1, statusInfo2, filteredProxies, maxConfigs, nameFormat), { headers });
  }

  let realLinks = [];
  cleanItems.forEach((cItem) => {
    cleanPorts.forEach((port) => {
      filteredProxies.forEach((proxy) => {
        const proxyIp = typeof proxy === "object" && proxy !== null ? proxy.ip : proxy;
        if (!proxyIp) return;
        const wsPath = encodeURIComponent(`/${config.tunnelPath}?proxy=${proxyIp}`);
        const name = encodeURIComponent(formatConfigName(nameFormat, proxy, cItem, port, user));
        realLinks.push(`vless://${user.uuid}@${cItem.addr}:${port}?encryption=none&security=tls&sni=${host}&fp=${fp}&type=ws&host=${host}&path=${wsPath}#${name}`);
      });

      const directPath = encodeURIComponent(`/${config.tunnelPath}`);
      const directName = encodeURIComponent(formatConfigName(nameFormat, { id: 'D', ip: 'Direct', tag: 'Direct', countryCode: '', latency: '0ms', speed: 'Max' }, cItem, port, user));
      realLinks.push(`vless://${user.uuid}@${cItem.addr}:${port}?encryption=none&security=tls&sni=${host}&fp=${fp}&type=ws&host=${host}&path=${directPath}#${directName}`);
    });
  });

  if (maxConfigs > 0 && realLinks.length > maxConfigs) realLinks = realLinks.slice(0, maxConfigs);
  const finalLinks = [...dummyLinks, ...realLinks];

  if (format === "raw") return new Response(finalLinks.join("\n"), { status: 200, headers });
  const base64Subs = btoa(unescape(encodeURIComponent(finalLinks.join("\n"))));
  return new Response(base64Subs, { status: 200, headers });
}

function buildBlockedClash(msg1, msg2) {
  return `port: 7890\nmode: rule\nproxies:\n  - name: "${msg1}"\n    type: socks5\n    server: 127.0.0.1\n    port: 1080\n  - name: "${msg2}"\n    type: socks5\n    server: 127.0.0.1\n    port: 1080\nrules:\n  - MATCH,DIRECT`;
}

function buildBlockedSingbox(msg1, msg2) {
  return JSON.stringify({ outbounds: [{ type: "direct", tag: msg1 }, { type: "direct", tag: msg2 }] }, null, 2);
}

export function buildClashMetaYaml(config, user, host, cleanItems, cleanPorts, fp, msg1, msg2, filteredProxies, maxConfigs, nameFormat) {
  let proxiesYaml = [
    `  - name: "${msg1}"\n    type: socks5\n    server: 127.0.0.1\n    port: 1080`,
    `  - name: "${msg2}"\n    type: socks5\n    server: 127.0.0.1\n    port: 1080`
  ];
  let proxyNames = [];
  let realProxies = [];

  cleanItems.forEach((cItem) => {
    cleanPorts.forEach((port) => {
      filteredProxies.forEach((proxy) => {
        const proxyIp = typeof proxy === "object" && proxy !== null ? proxy.ip : proxy;
        if (!proxyIp) return;
        const pName = formatConfigName(nameFormat, proxy, cItem, port, user);
        realProxies.push({
          name: pName,
          yaml: `  - name: "${pName}"\n    type: vless\n    server: ${cItem.addr}\n    port: ${port}\n    uuid: ${user.uuid}\n    udp: true\n    tls: true\n    sni: ${host}\n    client-fingerprint: ${fp}\n    network: ws\n    ws-opts:\n      path: "/${config.tunnelPath}?proxy=${proxyIp}"\n      headers:\n        Host: ${host}`
        });
      });
    });
  });

  if (maxConfigs > 0 && realProxies.length > maxConfigs) realProxies = realProxies.slice(0, maxConfigs);
  realProxies.forEach(p => { proxyNames.push(p.name); proxiesYaml.push(p.yaml); });

  return `port: 7890\nmode: rule\nproxies:\n${proxiesYaml.join("\n")}\nproxy-groups:\n  - name: PROXY\n    type: select\n    proxies:\n      - AUTO\n${proxyNames.map((n) => `      - "${n}"`).join("\n")}\n  - name: AUTO\n    type: url-test\n    url: http://cp.cloudflare.com/generate_204\n    interval: 300\n    proxies:\n${proxyNames.map((n) => `      - "${n}"`).join("\n")}\nrules:\n  - MATCH,PROXY`;
}

export function buildSingboxJson(config, user, host, cleanItems, cleanPorts, fp, msg1, msg2, filteredProxies, maxConfigs, nameFormat) {
  let outbounds = [{ type: "direct", tag: msg1 }, { type: "direct", tag: msg2 }];
  let realOutbounds = [];

  cleanItems.forEach((cItem) => {
    cleanPorts.forEach((port) => {
      filteredProxies.forEach((proxy) => {
        const proxyIp = typeof proxy === "object" && proxy !== null ? proxy.ip : proxy;
        if (!proxyIp) return;
        const pName = formatConfigName(nameFormat, proxy, cItem, port, user);
        realOutbounds.push({
          type: "vless",
          tag: pName,
          server: cItem.addr,
          server_port: parseInt(port),
          uuid: user.uuid,
          tls: { enabled: true, server_name: host, insecure: false, utls: { enabled: true, fingerprint: fp } },
          transport: { type: "ws", path: `/${config.tunnelPath}?proxy=${proxyIp}`, headers: { Host: host } }
        });
      });
    });
  });

  if (maxConfigs > 0 && realOutbounds.length > maxConfigs) realOutbounds = realOutbounds.slice(0, maxConfigs);
  return JSON.stringify({ outbounds: [{ type: "selector", tag: "select", outbounds: realOutbounds.map((o) => o.tag) }, ...outbounds, ...realOutbounds] }, null, 2);
}