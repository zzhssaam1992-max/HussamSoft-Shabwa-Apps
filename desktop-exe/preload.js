const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('HussamDesktopPrint', {
  printHtml: (htmlDoc) => ipcRenderer.send('hs-print-html', { html: String(htmlDoc || ''), autoPrint: true }),
  openPreviewHtml: (htmlDoc) => ipcRenderer.send('hs-print-html', { html: String(htmlDoc || ''), autoPrint: false })
});
