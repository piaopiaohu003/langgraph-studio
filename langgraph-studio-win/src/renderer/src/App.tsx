import { useEffect, useState } from 'react'
import type {
  BackendLogLine,
  BackendStatus,
  ProjectInfo,
  Settings
} from '../../shared/types'
import { api, errorMessage } from './lib'
import Welcome from './components/Welcome'
import Studio from './components/Studio'

export default function App(): JSX.Element {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [status, setStatus] = useState<BackendStatus | null>(null)
  const [project, setProject] = useState<ProjectInfo | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [logs, setLogs] = useState<BackendLogLine[]>([])

  useEffect(() => {
    let mounted = true
    void (async () => {
      try {
        const [loadedSettings, loadedStatus] = await Promise.all([
          api.getSettings(),
          api.getBackendStatus()
        ])
        if (!mounted) return
        setSettings(loadedSettings)
        setStatus(loadedStatus)
      } catch (err) {
        setError(errorMessage(err))
      }
    })()

    const offStatus = api.onBackendStatus((next) => {
      setStatus(next)
      if (next.state === 'error' && next.message) setError(next.message)
    })
    const offLog = api.onBackendLog((line) => {
      setLogs((previous) => [...previous.slice(-199), line])
    })

    return () => {
      mounted = false
      offStatus()
      offLog()
    }
  }, [])

  async function openProject(info: ProjectInfo): Promise<void> {
    if (!settings) return
    setError('')
    setBusy(`正在启动后端（${settings.mode}）…`)
    try {
      const saved = await api.saveSettings({ ...settings, lastProject: info.path })
      setSettings(saved)
      const nextStatus = await api.startBackend(info.path)
      setStatus(nextStatus)
      setProject(info)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  async function handleSelect(): Promise<void> {
    setError('')
    try {
      const info = await api.selectProject()
      if (info) await openProject(info)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function handleDemo(): Promise<void> {
    setError('')
    setBusy('正在准备 Demo 工作区…')
    try {
      const info = await api.createDemoProject()
      await openProject(info)
    } catch (err) {
      setError(errorMessage(err))
      setBusy('')
    }
  }

  async function handleResumeLast(): Promise<void> {
    if (!settings?.lastProject) return
    setError('')
    try {
      const info = await api.inspectProject(settings.lastProject)
      await openProject(info)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function updateSettings(patch: Partial<Settings>): Promise<void> {
    if (!settings) return
    const next = { ...settings, ...patch }
    setSettings(next)
    try {
      const saved = await api.saveSettings(patch)
      setSettings(saved)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  if (!settings) {
    return <div className="boot">加载中…</div>
  }

  if (project) {
    return (
      <Studio
        project={project}
        settings={settings}
        status={status}
        onSettings={(patch) => updateSettings(patch)}
        onChangeProject={async () => {
          await api.stopBackend()
          setProject(null)
        }}
      />
    )
  }

  return (
    <Welcome
      settings={settings}
      status={status}
      busy={busy}
      error={error}
      logs={logs}
      onChange={(patch) => void updateSettings(patch)}
      onOpenProject={() => void handleSelect()}
      onOpenDemo={() => void handleDemo()}
      onResumeLast={() => void handleResumeLast()}
    />
  )
}
