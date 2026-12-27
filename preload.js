/**
 * 预加载脚本：通过 contextBridge 安全地暴露主进程能力给渲染层。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  detectAdb: () => ipcRenderer.invoke('adb:detect'),
  listDevices: () => ipcRenderer.invoke('adb:devices'),
  getDeviceProps: (serial) => ipcRenderer.invoke('adb:device-props', serial),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  pickAdbFolder: () => ipcRenderer.invoke('settings:pick-adb'),
  openAdbDownload: () => ipcRenderer.invoke('settings:open-adb-download'),

  startTest: (opts) => ipcRenderer.invoke('test:start', opts),
  stopTest: () => ipcRenderer.invoke('test:stop'),

  openExternal: (url) => ipcRenderer.invoke('shell:open', url),

  onTestEvent: (channel, cb) => {
    const valid = ['progress', 'done', 'error'];
    if (!valid.includes(channel)) return () => {};
    const handler = (_e, data) => cb(data);
    ipcRenderer.on(`test:${channel}`, handler);
    return () => ipcRenderer.removeListener(`test:${channel}`, handler);
  },
});
