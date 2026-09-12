#!/usr/bin/env node

import { execSync, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import readline from 'readline';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const ask = (query) => new Promise((resolve) => rl.question(query, resolve));

console.log(`
\x1b[36m
  ⚡  A E T H E R   G A T E W A Y
  Enterprise-Grade VLESS + SOCKS5 Multi-Relay Platform
  Cloudflare Workers & D1 Database Engine
\x1b[0m
`);

async function run() {
  try {
    const defaultDir = "aether-gateway";
    let targetDir = await ask(`\x1b[33m? Directory to clone the project into (default: ./${defaultDir}): \x1b[0m`);
    targetDir = targetDir.trim() || defaultDir;
    const projectPath = path.resolve(process.cwd(), targetDir);

    if (fs.existsSync(projectPath)) {
      console.log(`\x1b[31m✖ Directory "${targetDir}" already exists. Please delete it or choose another name.\x1b[0m`);
      process.exit(1);
    }

    console.log(`\n\x1b[34m⬇ Downloading latest release from GitHub...\x1b[0m`);
    execSync(`git clone https://github.com/arshia-ab-dev/aether-gateway.git "${targetDir}"`, { stdio: 'inherit' });

    process.chdir(projectPath);

    console.log(`\n\x1b[34m📦 Installing dependencies...\x1b[0m`);
    execSync(`npm install`, { stdio: 'inherit' });

    console.log(`\n\x1b[34m🔑 Cloudflare Authentication\x1b[0m`);
    console.log(`Opening browser to authenticate with Cloudflare...`);
    execSync(`npx wrangler login`, { stdio: 'inherit' });

    console.log(`\n\x1b[34m⚡ Provisioning Cloudflare D1 Database...\x1b[0m`);
    const d1Output = execSync(`npx wrangler d1 create aether-gateway-db`, { encoding: 'utf8' });
    console.log(d1Output);

    // Extract the database ID automatically from the terminal output.
    const idMatch = d1Output.match(/database_id\s*=\s*"([^"]+)"/) || d1Output.match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
    
    if (idMatch) {
      const databaseId = idMatch[1] || idMatch[0];
      console.log(`\x1b[32m✔ Successfully extracted D1 Database ID: ${databaseId}\x1b[0m`);

      const tomlPath = path.join(projectPath, 'wrangler.toml');
      let tomlContent = fs.readFileSync(tomlPath, 'utf8');
      tomlContent = tomlContent.replace(/database_id\s*=\s*"[^"]*"/, `database_id = "${databaseId}"`);
      fs.writeFileSync(tomlPath, tomlContent, 'utf8');
      console.log(`\x1b[32m✔ Updated wrangler.toml with new Database ID.\x1b[0m`);
    } else {
      console.log(`\x1b[33m⚠ Could not automatically extract Database ID. Please paste it into wrangler.toml manually.\x1b[0m`);
    }

    console.log(`\n\x1b[34m🚀 Building & Deploying to Cloudflare Workers Edge Network...\x1b[0m`);
    execSync(`npm run deploy`, { stdio: 'inherit' });

    console.log(`
\x1b[32m
===========================================================
  🎉 AETHER GATEWAY DEPLOYED SUCCESSFULLY!
===========================================================
\x1b[0m
\x1b[1mNext Step:\x1b[0m
Visit your Worker's URL ending in \x1b[36m/setup\x1b[0m in your browser:
Example: \x1b[33mhttps://aether-gateway.<your-subdomain>.workers.dev/setup\x1b[0m

This will generate your initial admin credentials and launch your panel.
`);

  } catch (error) {
    console.error(`\n\x1b[31m✖ Deployment failed:\x1b[0m`, error.message);
  } finally {
    rl.close();
  }
}

run();