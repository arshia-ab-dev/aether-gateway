export async function handleReverseProxy(request, fakeDomain) {
  try {
    const url = new URL(request.url);
    url.hostname = fakeDomain || "www.speedtest.net";
    url.protocol = "https:";
    url.port = "443";

    const newHeaders = new Headers(request.headers);
    newHeaders.set("Host", url.hostname);
    newHeaders.set("Referer", `https://${url.hostname}/`);

    const hasBody = request.method !== "GET" && request.method !== "HEAD";

    return await fetch(
      new Request(url.toString(), {
        method: request.method,
        headers: newHeaders,
        body: hasBody ? request.body : undefined,
        redirect: "follow"
      })
    );
  } catch (e) {
    // Return a safe fallback response if the camouflage site is unavailable instead of crashing the Worker.
    return new Response(
      `<!DOCTYPE html><html><head><title>Welcome</title></head><body style="font-family:sans-serif;text-align:center;padding:50px;"><h1>Service Online</h1><p>The gateway is operational.</p></body></html>`,
      { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }
}