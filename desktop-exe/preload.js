const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('HussamDesktopPrint', {
  printHtml: (htmlDoc) => ipcRenderer.send('hs-print-html', { html: String(htmlDoc || ''), autoPrint: true }),
  openPreviewHtml: (htmlDoc) => ipcRenderer.send('hs-print-html', { html: String(htmlDoc || ''), autoPrint: false })
});

contextBridge.exposeInMainWorld('HussamDesktopUpdater', {
  getShellVersion: () => '16.24-CloudLive',
  applyCloudUpdate: () => ipcRenderer.send('hs-apply-cloud-update')
});
