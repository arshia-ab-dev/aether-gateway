import { loadConfig, setupInitialDB, generateRandomConfig } from "./config.js";
import { handleWebSocket } from "./tunnel/websocket.js";
import { handleMultiSubscription } from "./subscription/generator.js";
import { handleAdminPanel } from "./admin/router.js";
import { handleReverseProxy } from "./proxy.js";
import { renderSetupPage } from "./admin/ui/setup.js";
import { testSocksLatency } from "./socks5.js";

export default {
  async fetch(request, env, ctx) {
    // Global guard to mitigate Cloudflare 1101 errors.
    try {
      const { config, firstRun, dbConnected } = await loadConfig(env);
      const url = new URL(request.url);
      const upgradeHeader = request.headers.get("Upgrade");
      const decodedPath = decodeURIComponent(url.pathname);

      if (!dbConnected) {
        return new Response(
          `<!DOCTYPE html><html lang="en" class="dark"><head><script src="https://cdn.tailwindcss.com"></script></head><body class="bg-gray-950 text-gray-200 flex items-center justify-center min-h-screen"><div class="max-w-md bg-gray-900 border border-rose-800 rounded-xl p-6 shadow-2xl text-center"><h2 class="text-xl font-bold text-rose-500 mb-3">🔴 D1 DB Not Bound!</h2><p class="text-sm">Please bind D1 in wrangler.toml</p></div></body></html>`,
          { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
        );
      }

      if (firstRun) {
        if (decodedPath === "/setup") {
          const generated = await generateRandomConfig();
          await setupInitialDB(env, generated);
          return new Response(renderSetupPage(generated, request.headers.get("Host")), { headers: { "Content-Type": "text/html; charset=utf-8" } });
        }
        return new Response("Worker is ready. Visit /setup to initialize.", { status: 200 });
      }

      if (upgradeHeader === "websocket" && decodedPath.startsWith(`/${config.tunnelPath}`)) {
        return await handleWebSocket(request, env, config, ctx);
      }

      if (decodedPath === `/${config.subPath}`) return handleMultiSubscription(request, config);

      const pathSegments = decodedPath.split("/").filter(Boolean);
      if (pathSegments[0] === config.adminPath) return handleAdminPanel(request, env, config, dbConnected, ctx);

      return await handleReverseProxy(request, config.fakeWeb);
    } catch (fatalErr) {
      // Return a safe response on unexpected errors so Cloudflare does not render the 1101 page.
      return new Response("Gateway Protected: " + fatalErr.message, {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    }
  },

  // Cron job with a 50-request guard (tests up to 25 proxies per batch).
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        const { config, dbConnected } = await loadConfig(env);
        if (!dbConnected || !config || !config.enableCronCheck || config.proxyList.length === 0) return;

        // Limit the batch to 25 proxies to stay within Cloudflare's Subrequest cap.
        const batchToTest = [...config.proxyList].sort(() => 0.5 - Math.random()).slice(0, 25);
        const updateStmts = [];

        for (const p of batchToTest) {
          try {
            const res = await testSocksLatency(p.ip);
            updateStmts.push(
              env.DB.prepare("UPDATE proxies SET latency=?, status=?, totalTests = totalTests + 1, passedTests = passedTests + ? WHERE ip=?")
                .bind(res.ok ? res.latency + ' ms' : 'Fail', res.ok ? 'ok' : 'fail', res.ok ? 1 : 0, p.ip)
            );
          } catch (e) {}
        }

        if (updateStmts.length > 0) {
          await env.DB.batch(updateStmts);
        }
      } catch (e) {
        console.error("Cron check exception suppressed:", e);
      }
    })().catch(() => {}));
  }
};