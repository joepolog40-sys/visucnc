/* VisuCNC — application Windows : fenêtre, ouverture et suivi des fichiers, mise à jour automatique. */
'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, protocol } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..', 'app');
const EXT = ['mpr', 'mprx', 'mprxe', 'cix', 'xcs', 'nc', 'gcode', 'tap', 'cnc', 'iso', 'ngc', 'txt'];
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'";
let win = null,
  current = null,
  watching = false,
  waiting = null,
  ready = false;

protocol.registerSchemesAsPrivileged([{ scheme: 'visucnc', privileges: { standard: true, secure: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();

/* ---------- Fichiers ---------- */
const allowed = f => typeof f === 'string' && EXT.includes(path.extname(f).slice(1).toLowerCase());
const fromArgs = a => a.slice(1).find(x => !x.startsWith('-') && allowed(x) && fs.existsSync(x));
/* Composants woodWOP appelés par le programme : cherchés à côté du fichier et dans les dossiers ML4 voisins. */
function components(file, buf) {
  const near = {},
    dir = path.dirname(file);
  if (path.extname(file).toLowerCase() !== '.mpr') return near;
  for (const m of buf.toString('latin1').matchAll(/^IN="([^"\r\n]+\.mpr)"/gim)) {
    const parts = m[1].split(/[\\/]/).filter(q => q && q !== '..' && !/:/.test(q));
    const n = parts[parts.length - 1];
    const rel = path.join(...parts);
    if (near[n.toLowerCase()]) continue;
    for (const d of [dir, path.join(dir, 'ML4'), path.join(dir, '..', 'ML4'), path.join(dir, '..', '..', 'ML4')]) {
      for (const q of [rel, n]) {
        try {
          const f = path.join(d, q);
          if (!near[n.toLowerCase()] && fs.statSync(f).size < 2e6)
            near[n.toLowerCase()] = new Uint8Array(fs.readFileSync(f));
        } catch (_) {
          // absent de ce dossier : on essaie le suivant
        }
      }
    }
  }
  return near;
}
/* Dessin du même nom à côté du programme (04_Chassis.mpr + 04_Chassis.stp) : comparé automatiquement. */
function drawing(file) {
  try {
    const dir = path.dirname(file);
    const base = path.basename(file, path.extname(file)).normalize('NFC').toLowerCase();
    const n = fs.readdirSync(dir).find(
      f =>
        /\.(stp|step)$/i.test(f) &&
        f
          .replace(/\.[^.]+$/, '')
          .normalize('NFC')
          .toLowerCase() === base
    );
    if (n && fs.statSync(path.join(dir, n)).size < 80e6)
      return { name: n, data: new Uint8Array(fs.readFileSync(path.join(dir, n))) };
  } catch (e) {
    log(e);
  }
  return null;
}
function send(file, reload) {
  if (!allowed(file)) return false;
  try {
    if (fs.statSync(file).size > 40e6) {
      dialog.showErrorBox('VisuCNC', 'Fichier trop volumineux (plus de 40 Mo).');
      return false;
    }
    const buf = fs.readFileSync(file);
    if (!reload) {
      const old = current;
      current = file;
      if (watching) {
        if (old) fs.unwatchFile(old);
        follow();
      }
    }
    win.webContents.send('file', {
      name: path.basename(file),
      data: new Uint8Array(buf),
      near: components(file, buf),
      step: drawing(file),
      reload: !!reload
    });
    return true;
  } catch (e) {
    if (!reload) dialog.showErrorBox('VisuCNC', 'Lecture impossible : ' + e.message);
    return false;
  }
}
function follow() {
  fs.watchFile(current, { interval: 1000 }, (a, b) => {
    if (a.mtimeMs !== b.mtimeMs && a.size > 0) setTimeout(() => send(current, true), 250);
  });
}
async function choose() {
  const r = await dialog.showOpenDialog(win, {
    title: 'Ouvrir un programme CNC',
    properties: ['openFile'],
    filters: [{ name: 'Programmes CNC', extensions: EXT }]
  });
  if (!r.canceled) send(r.filePaths[0]);
}

/* ---------- Mise à jour automatique ---------- */
let updater = null,
  manual = false;
const tell = u => {
  if (win) win.webContents.send('update', u);
};
function setupUpdates() {
  if (!app.isPackaged) return;
  updater = require('electron-updater').autoUpdater;
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('update-available', i => tell({ text: 'Version ' + i.version + ' en cours de téléchargement…' }));
  updater.on('update-downloaded', i =>
    tell({
      text: 'La version ' + i.version + " est prête. Elle s'installera à la fermeture, ou tout de suite :",
      ready: true
    })
  );
  updater.on('update-not-available', () => {
    if (manual) tell({ text: 'VisuCNC est à jour (version ' + app.getVersion() + ').', hide: true });
    manual = false;
  });
  updater.on('error', e => {
    log(e);
    if (manual) tell({ text: 'Mise à jour impossible pour le moment. Vérifier la connexion Internet.', hide: true });
    manual = false;
  });
  check();
  setInterval(check, 4 * 3600e3);
}
const check = () => updater && updater.checkForUpdates().catch(log);
const log = e => {
  try {
    fs.appendFileSync(
      path.join(app.getPath('userData'), 'erreurs.log'),
      new Date().toISOString() + ' ' + ((e && e.stack) || e) + '\n'
    );
  } catch (_) {
    // journal impossible à écrire : sans conséquence
  }
};

/* ---------- Fenêtre ---------- */
function create() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 720,
    minHeight: 520,
    backgroundColor: '#e3e6e8',
    show: false,
    title: 'VisuCNC',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    win = null;
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadURL('visucnc://app/index.html');
}
const mine = e => win && e.sender === win.webContents;
ipcMain.handle('open', e => mine(e) && choose());
ipcMain.handle('open-path', (e, f) => mine(e) && send(f));
ipcMain.handle('watch', (e, on) => {
  if (!mine(e)) return false;
  if (current) fs.unwatchFile(current);
  watching = !!on;
  if (watching && current) follow();
  return watching;
});
ipcMain.handle('version', () => app.getVersion());
ipcMain.handle('install', e => {
  if (mine(e) && updater) updater.quitAndInstall();
});
ipcMain.on('ready', e => {
  if (!mine(e)) return;
  ready = true;
  if (waiting) {
    send(waiting);
    waiting = null;
  }
});

app.on('second-instance', (e, argv) => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  const f = fromArgs(argv);
  if (f) ready ? send(f) : (waiting = f);
});
app.on('window-all-closed', () => app.quit());
app.whenReady().then(() => {
  protocol.handle('visucnc', async req => {
    const f = path.normalize(path.join(ROOT, decodeURIComponent(new URL(req.url).pathname)));
    if (!f.startsWith(ROOT + path.sep)) return new Response('', { status: 403 });
    try {
      const type =
        {
          '.html': 'text/html; charset=utf-8',
          '.js': 'text/javascript; charset=utf-8',
          '.css': 'text/css; charset=utf-8'
        }[path.extname(f)] || 'application/octet-stream';
      return new Response(await fs.promises.readFile(f), {
        headers: { 'content-type': type, 'content-security-policy': CSP }
      });
    } catch (_) {
      return new Response('', { status: 404 });
    }
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Fichier',
        submenu: [
          { label: 'Ouvrir…', accelerator: 'Ctrl+O', click: choose },
          { type: 'separator' },
          { label: 'Quitter', role: 'quit' }
        ]
      },
      {
        label: 'Affichage',
        submenu: [
          { label: 'Plein écran', role: 'togglefullscreen' },
          { label: 'Agrandir le texte', role: 'zoomIn' },
          { label: 'Réduire le texte', role: 'zoomOut' },
          { label: 'Taille normale', role: 'resetZoom' },
          { type: 'separator' },
          { label: 'Outils de développement', role: 'toggleDevTools' }
        ]
      },
      {
        label: 'Aide',
        submenu: [
          {
            label: 'Rechercher une mise à jour',
            click: () => {
              manual = true;
              if (updater) check();
              else tell({ text: 'Les mises à jour ne fonctionnent que dans la version installée.', hide: true });
            }
          },
          {
            label: 'À propos de VisuCNC',
            click: () =>
              dialog.showMessageBox(win, {
                title: 'VisuCNC',
                message: 'VisuCNC ' + app.getVersion(),
                detail:
                  "Contrôle visuel de programmes CNC pour le bois.\nNe remplace pas la simulation du fabricant ni l'essai sur la machine."
              })
          }
        ]
      }
    ])
  );
  waiting = app.isPackaged ? fromArgs(process.argv) || null : null;
  create();
  setupUpdates();
});
