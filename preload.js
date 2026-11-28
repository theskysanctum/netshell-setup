'use strict'

// The renderer never touches Node, the filesystem or an emulator config: it asks the main process
// over these five channels and renders whatever comes back.

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('netshellSetup', {
  accent: () => ipcRenderer.invoke('theme:accent'),
  state: () => ipcRenderer.invoke('setup:state'),
  pickRoot: (kind) => ipcRenderer.invoke('setup:pick-root', kind),
  pickExe: (id) => ipcRenderer.invoke('setup:pick-exe', id),
  clearOverride: (id) => ipcRenderer.invoke('setup:clear-override', id),
  createFolders: () => ipcRenderer.invoke('setup:create-folders'),
  wire: () => ipcRenderer.invoke('setup:wire'),
  achievements: (payload) => ipcRenderer.invoke('setup:achievements', payload),
})
