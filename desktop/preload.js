'use strict';
/* 화면(웹 코드)에 노출하는 기능: 파일 저장 창, PDF·인쇄, 내 PC 저장소, srv4(SSH) 베텔게우스·업데이트, 금속 시세, AI 연결 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  saveFile: (filename, data) => ipcRenderer.invoke('save-file', filename, data),
  printPdf: (html, filename) => ipcRenderer.invoke('pdf', html, filename),
  savePdf: (html, filename) => ipcRenderer.invoke('pdf', html, filename),
  print: html => ipcRenderer.invoke('print', html),
  openDataFolder: () => ipcRenderer.invoke('open-data-folder'),
  copyText: text => ipcRenderer.invoke('clipboard:write', text),
  version: () => ipcRenderer.invoke('app:version'),
  store: {
    list: () => ipcRenderer.invoke('store:list'),
    load: id => ipcRenderer.invoke('store:load', id),
    save: (id, obj) => ipcRenderer.invoke('store:save', id, obj),
    remove: id => ipcRenderer.invoke('store:remove', id),
    loadCfg: () => ipcRenderer.invoke('cfg:load'),
    saveCfg: cfg => ipcRenderer.invoke('cfg:save', cfg),
  },
  server: {
    get: () => ipcRenderer.invoke('server:get'),
    set: cfg => ipcRenderer.invoke('server:set', cfg),
    test: () => ipcRenderer.invoke('server:test'),
  },
  betel: {
    sync: () => ipcRenderer.invoke('betel:sync'),
    load: () => ipcRenderer.invoke('betel:load'),
  },
  metals: {
    fetch: () => ipcRenderer.invoke('metals:fetch'),
    load: () => ipcRenderer.invoke('metals:load'),
    save: o => ipcRenderer.invoke('metals:save', o),
  },
  update: {
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'),
    onAvailable: fn => ipcRenderer.on('update:available', (e, info) => fn(info)),
    onProgress: fn => ipcRenderer.on('update:progress', (e, p) => fn(p)),
  },
  exchange: (action, key, payload) => ipcRenderer.invoke('exchange', action, key, payload),
  onDesignRequest: fn => ipcRenderer.on('exchange:open', () => fn()),
  onMenu: fn => ipcRenderer.on('menu', (e, what) => fn(what)),
});
