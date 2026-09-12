import { randomToken, hashPassword } from "./utils.js";

export const BASE_CONFIG = {
  fakeWeb: "www.speedtest.net",
  cleanHosts: "time.is #Cloudflare\n104.16.132.229 #CF-Clean",
  cleanPorts: "443, 8443, 2053, 2083, 2087, 2096",
  strictSubFormat: false,
  telegramSupport: "",
  fetchProxy: "",
  proxySources: "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt 50 #MainSource\nhttps://raw.githubusercontent.com/TheSpeedX/PROXY-List/refs/heads/master/socks5.txt 50 #",
  dohUrl: "https://cloudflare-dns.com/dns-query",
  fingerprint: "chrome",
  enableWhitelist: true,
  enableTrafficTracking: true,
  enableCronCheck: true,
  enableUdpDoh: true,
  pingTimeout: 5000,
  // Default format is configured to your specification.
  configNameFormat: "SOCKS5 [{id}] {proxyTagOrIp} {countryTag} - {cleanIpTagOrIp}:{port} | {username}"
};

export async function setupInitialDB(env, generated) {
  await env.DB.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS users (uuid TEXT PRIMARY KEY, name TEXT, isEnabled INTEGER, quotaGB REAL, usedBytes REAL, expireDate TEXT);
    CREATE TABLE IF NOT EXISTS proxies (id INTEGER PRIMARY KEY, ip TEXT UNIQUE, country TEXT, countryCode TEXT, latency TEXT, speed TEXT, totalTests INTEGER, passedTests INTEGER, status TEXT, tag TEXT);
  `);
  
  const appConfig = { ...generated };
  delete appConfig.users; delete appConfig.proxyList; delete appConfig._plainPasswordForSetup;
  
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('app_config', ?)").bind(JSON.stringify(appConfig)).run();
  await saveConfig(env, generated);
}

export async function generateRandomConfig() {
  const plainPassword = randomToken(10);
  const hashedPassword = await hashPassword(plainPassword);
  return {
    ...BASE_CONFIG,
    adminPath: `panel-${randomToken(6)}`,
    adminPasswordHash: hashedPassword,
    subPath: `sub-${randomToken(6)}`,
    tunnelPath: `tunnel-${randomToken(6)}`,
    users: [{ uuid: crypto.randomUUID(), name: "Admin", isEnabled: true, quotaGB: 0, usedBytes: 0, expireDate: "" }],
    proxyList: [],
    _plainPasswordForSetup: plainPassword
  };
}

export async function loadConfig(env) {
  if (!env.DB) return { config: null, firstRun: false, dbConnected: false };
  try {
    const res = await env.DB.prepare("SELECT value FROM settings WHERE key='app_config'").first();
    if (!res) return { config: null, firstRun: true, dbConnected: true };
    
    const config = { ...BASE_CONFIG, ...JSON.parse(res.value) };
    const users = (await env.DB.prepare("SELECT * FROM users").all()).results;
    const proxies = (await env.DB.prepare("SELECT * FROM proxies ORDER BY id ASC").all()).results;
    
    config.users = (users || []).map(u => ({ ...u, isEnabled: u.isEnabled === 1 }));
    config.proxyList = (proxies || []).map((p, idx) => ({ ...p, id: p.id || (idx + 1), tag: p.tag || "" }));
    return { config, firstRun: false, dbConnected: true };
  } catch (e) {
    return { config: null, firstRun: true, dbConnected: true };
  }
}

export async function saveConfig(env, newConfig) {
  if (!env.DB) throw new Error("D1 is NOT bound.");
  try { await env.DB.exec("ALTER TABLE proxies ADD COLUMN tag TEXT;"); } catch (e) {}

  const appConfig = { ...newConfig };
  delete appConfig.users; delete appConfig.proxyList; delete appConfig._plainPasswordForSetup;
  
  const uniqueUsers = [];
  const seenUuids = new Set();
  for (const u of (newConfig.users || [])) {
    if (u.uuid && !seenUuids.has(u.uuid)) {
      seenUuids.add(u.uuid);
      uniqueUsers.push(u);
    }
  }

  const uniqueProxies = [];
  const seenIps = new Set();
  for (const p of (newConfig.proxyList || [])) {
    const rawIp = (typeof p === 'object' && p !== null ? p.ip : p || '').trim();
    if (rawIp && !seenIps.has(rawIp)) {
      seenIps.add(rawIp);
      uniqueProxies.push(typeof p === 'object' ? p : { ip: rawIp });
    }
  }

  const stmts = [
    env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('app_config', ?)").bind(JSON.stringify(appConfig)),
    env.DB.prepare("DELETE FROM users"),
    ...uniqueUsers.map(u => 
      env.DB.prepare("INSERT INTO users (uuid, name, isEnabled, quotaGB, usedBytes, expireDate) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(u.uuid, u.name, u.isEnabled ? 1 : 0, u.quotaGB || 0, u.usedBytes || 0, u.expireDate || "")
    ),
    env.DB.prepare("DELETE FROM proxies"),
    ...uniqueProxies.map((p, idx) => {
      const ip = (typeof p === 'object' && p !== null ? p.ip : p).trim();
      const currentId = idx + 1;
      return env.DB.prepare("INSERT OR REPLACE INTO proxies (id, ip, country, countryCode, latency, speed, totalTests, passedTests, status, tag) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(currentId, ip, p.country || '', p.countryCode || '', p.latency || 'Untested', p.speed || 'Untested', p.totalTests || 0, p.passedTests || 0, p.status || 'untested', p.tag || '');
    })
  ];

  const CHUNK_SIZE = 50;
  for (let i = 0; i < stmts.length; i += CHUNK_SIZE) {
    await env.DB.batch(stmts.slice(i, i + CHUNK_SIZE));
  }
}