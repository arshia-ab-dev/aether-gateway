import dashboardHtml from '../../views/dashboard.html';

export function renderDashboard(config, subBase, isDBConnected) {
  const clientData = {
    ...config,
    subBase,
    isDBConnected
  };
  return dashboardHtml.replace('{{CONFIG_JSON}}', JSON.stringify(clientData));
}
