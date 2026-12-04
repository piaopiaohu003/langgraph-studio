import { contextBridge, ipcRenderer } from 'electron'
import type {
  BackendLogLine,
  BackendStatus,
  ProjectChange,
  Settings,
  StreamEvent,
  StudioApi
} from '../shared/types'

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const handler = (_event: unknown, payload: T): void => callback(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: StudioApi = {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch: Partial<Settings>) => ipcRenderer.invoke('settings:save', patch),
  selectProject: () => ipcRenderer.invoke('project:select'),
  inspectProject: (dir: string) => ipcRenderer.invoke('project:inspect', dir),
  createDemoProject: () => ipcRenderer.invoke('project:demo'),
  readConfig: (dir: string) => ipcRenderer.invoke('project:read-config', dir),
  saveConfig: (dir: string, text: string) => ipcRenderer.invoke('project:save-config', dir, text),
  openInCode: (dir: string) => ipcRenderer.invoke('project:open-code', dir),
  startBackend: (dir: string) => ipcRenderer.invoke('backend:start', dir),
  stopBackend: () => ipcRenderer.invoke('backend:stop'),
  restartBackend: (dir: string) => ipcRenderer.invoke('backend:restart', dir),
  getBackendStatus: () => ipcRenderer.invoke('backend:status'),
  apiRequest: (method, path, body) => ipcRenderer.invoke('api:request', { method, path, body }),
  streamStart: (runId, path, body) => ipcRenderer.invoke('api:stream:start', { runId, path, body }),
  streamCancel: (runId) => ipcRenderer.invoke('api:stream:cancel', runId),
  onStreamEvent: (cb) => subscribe<StreamEvent>('api:stream', cb),
  onBackendLog: (cb) => subscribe<BackendLogLine>('backend:log', cb),
  onBackendStatus: (cb) => subscribe<BackendStatus>('backend:status', cb),
  onProjectChanged: (cb) => subscribe<ProjectChange>('project:changed', cb)
}

contextBridge.exposeInMainWorld('studioApi', api)
