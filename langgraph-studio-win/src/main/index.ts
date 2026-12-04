import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import chokidar, { type FSWatcher } from 'chokidar'
import { ApiClient } from './apiClient'
import { Backend } from './backend'
import { inspectProject, readProjectConfig, writeProjectConfig } from './project'
import { loadSettings, saveSettings } from './settings'
import type { Settings } from '../shared/types'

let mainWindow: BrowserWindow | null = null
let backend: Backend
let apiClient: ApiClient
let watcher: FSWatcher | null = null
let restartTimer: NodeJS.Timeout | null = null
let ignoreConfigRestartUntil = 0
const streams = new Map<string, AbortController>()

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0b0f17',
    title: 'LangGraph Studio Win',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  backend.on('log', (line) => {
    if (!mainWindow?.isDestroyed()) mainWindow?.webContents.send('backend:log', line)
  })
  backend.on('status', (status) => {
    if (!mainWindow?.isDestroyed()) mainWindow?.webContents.send('backend:status', status)
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

async function startWatching(projectDir: string): Promise<void> {
  await watcher?.close()
  watcher = chokidar.watch(projectDir, {
    ignoreInitial: true,
    ignored: /(^|[/\\])(node_modules|\.git|\.langgraph|__pycache__)([/\\]|$)/
  })

  watcher.on('all', (event, changedPath) => {
    const isPython = changedPath.endsWith('.py')
    const isConfig = changedPath.endsWith('langgraph.json')
    if (!isPython && !isConfig) return

    if (!mainWindow?.isDestroyed()) {
      mainWindow?.webContents.send('project:changed', { path: changedPath, event })
    }
    if (!isConfig) return
    if (Date.now() < ignoreConfigRestartUntil) return

    void (async () => {
      const current = await loadSettings()
      if (!current.autoReload || current.mode === 'demo') return
      if (restartTimer) clearTimeout(restartTimer)
      restartTimer = setTimeout(() => {
        void (async () => {
          try {
            await backend.restart(projectDir)
            if (!mainWindow?.isDestroyed()) {
              mainWindow?.webContents.send('backend:status', backend.getStatus())
            }
          } catch {
            // 错误已通过状态事件上报
          }
        })()
      }, 900)
    })()
  })
}

async function createDemoProject(): Promise<string> {
  const dir = join(app.getPath('userData'), 'demo-project')
  await fs.mkdir(dir, { recursive: true })

  const config = {
    dependencies: ['.'],
    graphs: { agent: './agent.py:graph' },
    env: '.env'
  }
  await fs.writeFile(join(dir, 'langgraph.json'), JSON.stringify(config, null, 2), 'utf8')

  const agentSource = `from typing import Annotated, TypedDict
from langgraph.graph import END, START, StateGraph

class State(TypedDict):
    messages: Annotated[list, lambda left, right: left + right]

def agent(state: State):
    return {"messages": [{"role": "assistant", "content": "hello from the demo agent"}]}

def tools(state: State):
    return {"messages": [{"role": "tool", "content": "demo tool result"}]}

builder = StateGraph(State)
builder.add_node("agent", agent)
builder.add_node("tools", tools)
builder.add_edge(START, "agent")
builder.add_edge("agent", "tools")
builder.add_edge("tools", END)
graph = builder.compile()
`
  await fs.writeFile(join(dir, 'agent.py'), agentSource, 'utf8').catch(() => undefined)
  await fs
    .writeFile(join(dir, '.env.example'), 'OPENAI_API_KEY=\nLANGSMITH_API_KEY=\n', 'utf8')
    .catch(() => undefined)

  return dir
}

function registerIpc(): void {
  ipcMain.handle('settings:get', () => loadSettings())
  ipcMain.handle('settings:save', (_event, patch: Partial<Settings>) => saveSettings(patch))

  ipcMain.handle('project:select', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择包含 langgraph.json 的项目目录',
      properties: ['openDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return inspectProject(result.filePaths[0])
  })

  ipcMain.handle('project:inspect', (_event, dir: string) => inspectProject(dir))
  ipcMain.handle('project:demo', async () => inspectProject(await createDemoProject()))
  ipcMain.handle('project:read-config', (_event, dir: string) => readProjectConfig(dir))
  ipcMain.handle('project:save-config', async (_event, dir: string, text: string) => {
    ignoreConfigRestartUntil = Date.now() + 4_000
    return writeProjectConfig(dir, text)
  })

  ipcMain.handle('project:open-code', (_event, dir: string) => {
    const child = spawn('code', [dir], {
      shell: true,
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    })
    child.on('error', () => undefined)
    child.unref()
  })

  ipcMain.handle('backend:start', async (_event, dir: string) => {
    const status = await backend.start(dir)
    await startWatching(dir)
    return status
  })

  ipcMain.handle('backend:restart', async (_event, dir: string) => {
    const status = await backend.restart(dir)
    await startWatching(dir)
    return status
  })

  ipcMain.handle('backend:stop', async () => {
    await watcher?.close()
    watcher = null
    await backend.stop()
  })

  ipcMain.handle('backend:status', () => backend.getStatus())

  ipcMain.handle('api:request', (_event, payload: { method: string; path: string; body?: unknown }) =>
    apiClient.request(payload.method, payload.path, payload.body)
  )

  ipcMain.handle(
    'api:stream:start',
    (event, payload: { runId: string; path: string; body: unknown }) => {
      const controller = new AbortController()
      streams.set(payload.runId, controller)
      const sender = event.sender

      void apiClient
        .stream(
          payload.path,
          payload.body,
          payload.runId,
          (streamEvent) => {
            if (!sender.isDestroyed()) sender.send('api:stream', streamEvent)
          },
          controller.signal
        )
        .catch((err: Error) => {
          if (err.name === 'AbortError') return
          if (!sender.isDestroyed()) {
            sender.send('api:stream', {
              runId: payload.runId,
              event: 'error',
              data: { message: err.message }
            })
          }
        })
        .finally(() => streams.delete(payload.runId))
    }
  )

  ipcMain.handle('api:stream:cancel', (_event, runId: string) => {
    streams.get(runId)?.abort()
    streams.delete(runId)
  })
}

app.whenReady().then(() => {
  backend = new Backend(loadSettings)
  apiClient = new ApiClient(() => {
    const status = backend.getStatus()
    return status.state === 'running' ? status.port : null
  })
  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  void watcher?.close()
  void backend?.stop()
})
