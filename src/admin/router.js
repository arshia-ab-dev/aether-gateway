import { saveConfig } from "../config.js";
import { fetchSourceWithProxy, testSocksLatency, testSocksSpeed } from "../socks5.js";
import { renderLoginPage } from "./ui/login.js";
import { renderDashboard } from "./ui/dashboard.js";
import { hashPassword } from "../utils.js";
import { createSessionCookie, clearSessionCookie, isAuthenticated, checkPassword, invalidateAllSessions } from "./auth.js";

// Extract the clean IP address (without the port) and resolve the exact country from ip-api.
async function enrichProxiesWithGeo(proxies) {
  const missing = proxies.filter(p => !p.countryCode || p.countryCode === '' || p.country === 'Unknown');
  if (missing.length === 0) return;

  const ipToProxies = new Map();
  for (const p of missing) {
    const raw = (p.ip || '').trim();
    // Strip the port from IPv4 or IPv6 addresses.
    const cleanIp = raw.startsWith('[') ? raw.replace(/^\[|\]:\d+$/g, '') : raw.split(':')[0].trim();
    if (cleanIp) {
      if (!ipToProxies.has(cleanIp)) ipToProxies.set(cleanIp, []);
      ipToProxies.get(cleanIp).push(p);
    }
  }

  const uniqueIps = Array.from(ipToProxies.keys());
  for (let i = 0; i < uniqueIps.length; i += 100) {
    const chunk = uniqueIps.slice(i, i + 100);
    try {
      const res = await fetch("http://ip-api.com/batch?fields=query,status,country,countryCode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(chunk)
      });
      const data = await res.json();
      if (Array.isArray(data)) {
        for (const item of data) {
          if (item.status === 'success' && ipToProxies.has(item.query)) {
            for (const p of ipToProxies.get(item.query)) {
              p.country = item.country || 'Unknown';
              p.countryCode = item.countryCode || '';
            }
          }
        }
      }
    } catch (e) {}
  }
}

export async function handleAdminPanel(request, env, config, isDBConnected, ctx) {
  const url = new URL(request.url);
  const cleanPath = url.pathname.replace(/\/+$/, "");
  const pingTimeout = config.pingTimeout || 5000;

  if (cleanPath === `/${config.adminPath}/login` && request.method === "POST") {
    const formData = await request.formData();
    if (await checkPassword(formData.get("password"), config.adminPasswordHash)) {
      return new Response(null, { status: 302, headers: { Location: `/${config.adminPath}`, "Set-Cookie": await createSessionCookie(env, config) } });
    }
    return new Response(renderLoginPage(config.adminPath, isDBConnected, "Invalid password!"), { status: 401, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }

  if (cleanPath === `/${config.adminPath}/logout`) {
    if (isDBConnected) await invalidateAllSessions(env);
    return new Response(null, { status: 302, headers: { Location: `/${config.adminPath}`, "Set-Cookie": clearSessionCookie() } });
  }

  if (!(await isAuthenticated(request, env, config))) {
    return new Response(renderLoginPage(config.adminPath, isDBConnected), { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }

  if (cleanPath === `/${config.adminPath}/test-session` && request.method === "GET") {
    try {
      const res = await env.DB.prepare("SELECT value FROM settings WHERE key='test_session'").first();
      return new Response(res ? res.value : JSON.stringify({ status: "idle" }), { headers: { "Content-Type": "application/json" } });
    } catch(e) { return new Response(JSON.stringify({ status: "idle" }), { headers: { "Content-Type": "application/json" } }); }
  }

  if (cleanPath === `/${config.adminPath}/test-session-start` && request.method === "POST") {
    try {
      const { ips, testType } = await request.json();
      const session = { status: "running", testType: testType || "full", total: ips.length, completed: 0, queue: ips };
      await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('test_session', ?)").bind(JSON.stringify(session)).run();
      return new Response(JSON.stringify({ success: true, session }), { headers: { "Content-Type": "application/json" } });
    } catch(e) { return new Response(JSON.stringify({ success: false, error: e.message }), { status: 500 }); }
  }

  // Run the test in stages with precise separation between test types.
  if (cleanPath === `/${config.adminPath}/test-session-step` && request.method === "POST") {
    try {
      const res = await env.DB.prepare("SELECT value FROM settings WHERE key='test_session'").first();
      if (!res) return new Response(JSON.stringify({ finished: true }));
      const session = JSON.parse(res.value);

      if (session.status !== "running" || !session.queue || session.queue.length === 0) {
        return new Response(JSON.stringify({ finished: true, session }));
      }

      const chunk = session.queue.splice(0, 5);
      const results = {};
      const updateStmts = [];

      await Promise.all(chunk.map(async (ip) => {
        let lat = undefined;
        let spd = undefined;
        let isPass = 0;

        try {
          if (session.testType === "speed_only" || session.testType === "speed_alive") {
            // Measure speed only without altering previous ping results.
            const speedRes = await testSocksSpeed(ip);
            spd = speedRes.ok ? speedRes.speed : "Fail";
            isPass = speedRes.ok ? 1 : 0;
          } else if (session.testType === "ping") {
            // Measure ping only without altering previous speed results.
            const pingRes = await testSocksLatency(ip, pingTimeout);
            lat = pingRes.ok ? pingRes.latency + " ms" : "Fail";
            isPass = pingRes.ok ? 1 : 0;
          } else {
            // Full test (ping first, then speed if ping succeeds).
            const pingRes = await testSocksLatency(ip, pingTimeout);
            if (pingRes.ok) {
              lat = pingRes.latency + " ms";
              isPass = 1;
              const speedRes = await testSocksSpeed(ip);
              spd = speedRes.ok ? speedRes.speed : "Fail";
            } else {
              lat = "Fail";
              spd = "Fail";
            }
          }
        } catch (e) {}

        const resItem = {};
        if (lat !== undefined) resItem.ping = lat;
        if (spd !== undefined) resItem.speed = spd;
        results[ip] = resItem;

        if (session.testType === "speed_only" || session.testType === "speed_alive") {
          updateStmts.push(env.DB.prepare("UPDATE proxies SET speed=?, status=? WHERE ip=?").bind(spd, isPass ? 'ok' : 'fail', ip));
        } else if (session.testType === "ping") {
          updateStmts.push(env.DB.prepare("UPDATE proxies SET latency=?, status=?, totalTests = totalTests + 1, passedTests = passedTests + ? WHERE ip=?").bind(lat, isPass ? 'ok' : 'fail', isPass, ip));
        } else {
          updateStmts.push(env.DB.prepare("UPDATE proxies SET latency=?, speed=?, status=?, totalTests = totalTests + 1, passedTests = passedTests + ? WHERE ip=?").bind(lat, spd, isPass ? 'ok' : 'fail', isPass, ip));
        }
      }));

      session.completed += chunk.length;
      if (session.queue.length === 0) session.status = "idle";

      updateStmts.push(env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('test_session', ?)").bind(JSON.stringify(session)));
      await env.DB.batch(updateStmts);

      return new Response(JSON.stringify({ success: true, session, results }), { headers: { "Content-Type": "application/json" } });
    } catch(e) { return new Response(JSON.stringify({ success: false, error: e.message }), { status: 500 }); }
  }

  if (cleanPath === `/${config.adminPath}/test-session-pause` && request.method === "POST") {
    try {
      const res = await env.DB.prepare("SELECT value FROM settings WHERE key='test_session'").first();
      if (res) {
        const session = JSON.parse(res.value);
        session.status = "paused";
        await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('test_session', ?)").bind(JSON.stringify(session)).run();
      }
      return new Response(JSON.stringify({ success: true }));
    } catch(e) { return new Response(JSON.stringify({ success: false })); }
  }

  if (cleanPath === `/${config.adminPath}/test-session-resume` && request.method === "POST") {
    try {
      const res = await env.DB.prepare("SELECT value FROM settings WHERE key='test_session'").first();
      if (res) {
        const session = JSON.parse(res.value);
        session.status = "running";
        await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('test_session', ?)").bind(JSON.stringify(session)).run();
      }
      return new Response(JSON.stringify({ success: true }));
    } catch(e) { return new Response(JSON.stringify({ success: false })); }
  }

  if (cleanPath === `/${config.adminPath}/test-session-stop` && request.method === "POST") {
    try {
      await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('test_session', ?)").bind(JSON.stringify({ status: "idle" })).run();
      return new Response(JSON.stringify({ success: true }));
    } catch(e) { return new Response(JSON.stringify({ success: false })); }
  }

  if (cleanPath === `/${config.adminPath}/delete-selected-proxies` && request.method === "POST") {
    try {
      const { ips } = await request.json();
      if (ips && ips.length > 0) {
        const stmts = ips.map(ip => env.DB.prepare("DELETE FROM proxies WHERE ip=?").bind(ip));
        for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
      }
      return new Response(JSON.stringify({ success: true }));
    } catch(e) { return new Response(JSON.stringify({ success: false, error: e.message }), { status: 500 }); }
  }

  // Manually resolve countries for any ambiguous proxy endpoints.
  if (cleanPath === `/${config.adminPath}/resolve-all-geo` && request.method === "POST") {
    try {
      await enrichProxiesWithGeo(config.proxyList);
      await saveConfig(env, config);
      return new Response(JSON.stringify({ success: true }));
    } catch(e) { return new Response(JSON.stringify({ success: false, error: e.message }), { status: 500 }); }
  }

  if (cleanPath === `/${config.adminPath}/fetch-sources` && request.method === "POST") {
    try {
      const { fetchProxy, proxySources } = await request.json().catch(() => ({}));
      const sourcesLines = (proxySources || config.proxySources).split("\n").map(s => s.trim()).filter(Boolean);
      const ipRegex = /\b(?:\d{1,3}\.){3}\d{1,3}:\d{2,5}\b/g;
      
      let newIps = new Set();
      for (const line of sourcesLines) {
        if (line.startsWith("#")) continue;
        const [cleanPart] = line.split("#");
        const parts = cleanPart.trim().split(/\s+/);
        const srcUrl = parts[0];
        const limit = parts[1] ? parseInt(parts[1]) : 100;

        if (!srcUrl) continue;
        const text = await fetchSourceWithProxy(srcUrl, fetchProxy !== undefined ? fetchProxy : config.fetchProxy, pingTimeout);
        if (text) {
          const matches = text.match(ipRegex) || [];
          matches.slice(0, limit).forEach(ip => newIps.add(ip));
        }
      }

      const existingIps = new Set(config.proxyList.map(p => p.ip));
      const combined = [...config.proxyList];
      newIps.forEach(ip => {
        if (!existingIps.has(ip)) {
          combined.push({ ip, country: 'Unknown', countryCode: '', latency: 'Untested', speed: 'Untested', totalTests: 0, passedTests: 0, status: 'untested', tag: '' });
        }
      });

      // Auto-detect country information.
      await enrichProxiesWithGeo(combined);

      config.proxyList = combined;
      await saveConfig(env, { ...config, fetchProxy, proxySources });
      return new Response(JSON.stringify({ success: true }), { headers: { "Content-Type": "application/json" } });
    } catch (e) { return new Response(JSON.stringify({ success: false, error: e.message }), { status: 500, headers: { "Content-Type": "application/json" } }); }
  }

  if (cleanPath === `/${config.adminPath}/save` && request.method === "POST") {
    try {
      const body = await request.json();
      let newPasswordHash = config.adminPasswordHash;
      if (body.adminPassword && body.adminPassword.trim() !== "") {
        newPasswordHash = await hashPassword(body.adminPassword.trim());
      }
      delete body.adminPassword;

      // Auto-detect the location of each new proxy entered manually in the text box.
      if (body.proxyList) {
        await enrichProxiesWithGeo(body.proxyList);
      }

      await saveConfig(env, { ...config, ...body, adminPasswordHash: newPasswordHash });
      return new Response(JSON.stringify({ success: true }), { headers: { "Content-Type": "application/json" } });
    } catch (err) {
      return new Response(JSON.stringify({ success: false, error: err.message }), { status: 500, headers: { "Content-Type": "application/json" } });
    }
  }

  return new Response(renderDashboard(config, `https://${request.headers.get("Host")}/${config.subPath}`, isDBConnected), { headers: { "Content-Type": "text/html; charset=utf-8" } });
}