// Application de bureau : une fenêtre qui affiche Jokko RAN, sans serveur ni navigateur.
const { app, BrowserWindow, Menu, net, protocol, session, shell } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const RACINE = path.join(__dirname, 'app');
protocol.registerSchemesAsPrivileged([{ scheme: 'jokko', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

function ouvrir() {
  const fenetre = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600, backgroundColor: '#e6edf3', title: 'Jokko RAN',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  // Les liens externes s'ouvrent dans le navigateur, jamais dans l'application.
  fenetre.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) shell.openExternal(url); return { action: 'deny' }; });
  fenetre.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('jokko://')) return;
    e.preventDefault();
    if (url.startsWith('https://')) shell.openExternal(url);
  });
  fenetre.loadURL('jokko://app/index.html');
  return fenetre;
}

app.whenReady().then(() => {
  protocol.handle('jokko', (requete) => {
    const relatif = path.normalize(decodeURIComponent(new URL(requete.url).pathname));
    const fichier = path.join(RACINE, relatif === '/' ? 'index.html' : relatif);
    if (!fichier.startsWith(RACINE + path.sep)) return new Response('Interdit', { status: 403 });
    return net.fetch(pathToFileURL(fichier).toString());
  });
  // Les serveurs de tuiles d'OpenStreetMap demandent que l'application s'identifie.
  session.defaultSession.setUserAgent(`JokkoRAN/${app.getVersion()}`);
  session.defaultSession.setPermissionRequestHandler((_, __, repondre) => repondre(false));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'Fichier', submenu: [{ label: 'Imprimer', accelerator: 'CmdOrCtrl+P', click: (_, f) => f?.webContents.print() }, { type: 'separator' }, { role: 'quit', label: 'Quitter' }] },
    { label: 'Édition', submenu: [{ role: 'cut', label: 'Couper' }, { role: 'copy', label: 'Copier' }, { role: 'paste', label: 'Coller' }, { role: 'selectAll', label: 'Tout sélectionner' }] },
    { label: 'Affichage', submenu: [{ role: 'zoomIn', label: 'Agrandir' }, { role: 'zoomOut', label: 'Réduire' }, { role: 'resetZoom', label: 'Taille normale' }, { role: 'togglefullscreen', label: 'Plein écran' }, { type: 'separator' }, { role: 'reload', label: 'Recharger' }] },
  ]));
  ouvrir();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) ouvrir(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
