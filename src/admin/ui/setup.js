export function renderSetupPage(config, host) {
  const adminUrl = `https://${host}/${config.adminPath}`;
  const subUrl = `https://${host}/${config.subPath}`;

  return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8"><title>First-Run Setup</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <script src="https://cdn.tailwindcss.com"></script>
  <script>
    tailwind.config = { darkMode: 'class', theme: { extend: { colors: { gray: { 850: '#1f2937' } } } } }
  </script>
</head>
<body class="bg-gray-950 text-gray-200 font-sans flex items-center justify-center min-h-screen p-4">
  <div class="w-full max-w-lg bg-gray-900 border border-gray-800 rounded-xl shadow-2xl p-6 md:p-8">
    <h2 class="text-2xl font-bold text-sky-400 mb-2">🎉 Setup Complete</h2>
    <p class="text-gray-400 text-sm mb-6">Random credentials were generated for this deployment. This page will not be shown again — save this information now.</p>

    <div class="bg-amber-900/50 border border-amber-700/50 text-amber-400 px-4 py-3 rounded-lg text-sm font-semibold mb-6">
      This page is shown only once. Refreshing or reopening this URL will now show the camouflage site instead.
    </div>

    <div class="space-y-4 mb-8">
      <div>
        <label class="block text-xs font-bold text-gray-500 uppercase mb-1">Admin Panel URL</label>
        <code class="block bg-gray-950 border border-gray-800 rounded-lg p-3 font-mono text-sm break-all text-gray-300">${adminUrl}</code>
      </div>
      <div>
        <label class="block text-xs font-bold text-gray-500 uppercase mb-1">Initial Admin Password</label>
        <code class="block bg-gray-950 border border-gray-800 rounded-lg p-3 font-mono text-sm break-all text-gray-300">${config._plainPasswordForSetup}</code>
      </div>
      <div>
        <label class="block text-xs font-bold text-gray-500 uppercase mb-1">Subscription Base URL</label>
        <code class="block bg-gray-950 border border-gray-800 rounded-lg p-3 font-mono text-sm break-all text-gray-300">${subUrl}</code>
      </div>
      <div>
        <label class="block text-xs font-bold text-gray-500 uppercase mb-1">Secret Tunnel Path</label>
        <code class="block bg-gray-950 border border-gray-800 rounded-lg p-3 font-mono text-sm break-all text-gray-300">/${config.tunnelPath}</code>
      </div>
    </div>

    <a href="/${config.adminPath}" class="inline-block w-full text-center bg-sky-600 hover:bg-sky-500 text-white font-bold py-3 rounded-lg transition shadow-lg">
      Go to Admin Panel →
    </a>
  </div>
</body>
</html>`;
}