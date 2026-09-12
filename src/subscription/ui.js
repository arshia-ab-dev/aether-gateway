import subHtml from '../views/subscription.html';

export function renderSubscriptionPage(user, config, host, clientIp) {
  const clientData = { user, config, host, clientIp };
  return subHtml.replace('{{SUB_DATA}}', JSON.stringify(clientData));
}
