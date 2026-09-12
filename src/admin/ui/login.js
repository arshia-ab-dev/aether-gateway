export function renderLoginPage(adminPath, isKVConnected, errorMessage) {
  return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8"><title>Login - VLESS Platform</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-gray-950 text-gray-200 font-sans flex items-center justify-center min-h-screen p-4">
  <div class="w-full max-w-sm bg-gray-900 border border-gray-800 rounded-xl shadow-2xl p-6 md:p-8">
    <h2 class="text-2xl font-bold text-sky-400 text-center mb-6">Control Center</h2>
    
    <div class="text-center text-sm font-semibold p-2 rounded-lg mb-6 ${isKVConnected ? 'bg-emerald-900/50 text-emerald-400 border border-emerald-800' : 'bg-rose-900/50 text-rose-400 border border-rose-800'}">
      ${isKVConnected ? "🟢 KV Connected" : "🔴 Warning: CONFIG_KV Unbound"}
    </div>

    ${errorMessage ? `<div class="bg-rose-900/50 border border-rose-800 text-rose-400 p-3 rounded-lg text-sm text-center mb-6">${errorMessage}</div>` : ""}
    
    <form method="POST" action="/${adminPath}/login" class="space-y-4">
      <input type="password" name="password" placeholder="Admin Password" required class="w-full bg-gray-950 border border-gray-800 rounded-lg p-3 text-gray-200 focus:outline-none focus:border-sky-500 transition" />
      <button type="submit" class="w-full bg-sky-600 hover:bg-sky-500 text-white font-bold py-3 rounded-lg transition shadow-lg">Sign In</button>
    </form>
  </div>
</body>
</html>`;
}