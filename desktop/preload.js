'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  open: () => ipcRenderer.invoke('open'),
  openDropped: f => { const p = webUtils.getPathForFile(f); return p ? ipcRenderer.invoke('open-path', p) : Promise.resolve(false); },
  watch: on => ipcRenderer.invoke('watch', !!on),
  version: () => ipcRenderer.invoke('version'),
  install: () => ipcRenderer.invoke('install'),
  report: u => ipcRenderer.invoke('report', String(u)),
  copy: t => ipcRenderer.invoke('copy', String(t)),
  ready: () => ipcRenderer.send('ready'),
  onFile: f => { ipcRenderer.on('file', (e, d) => f(d)); },
  onUpdate: f => { ipcRenderer.on('update', (e, d) => f(d)); }
});
