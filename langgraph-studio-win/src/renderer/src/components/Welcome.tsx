import type { BackendLogLine, BackendStatus, BackendMode, Settings } from '../../../shared/types'

interface Props {
  settings: Settings
  status: BackendStatus | null
  busy: string
  error: string
  logs: BackendLogLine[]
  onChange: (patch: Partial<Settings>) => void
  onOpenProject: () => void
  onOpenDemo: () => void
  onResumeLast: () => void
}

const MODES: Array<{ id: BackendMode; title: string; desc: string }> = [
  {
    id: 'demo',
    title: 'Demo（推荐先试）',
    desc: '内置内存版 LangGraph API，无需 Docker / Python，可直接体验图、线程、状态 Fork 与断点调试。'
  },
  {
    id: 'docker',
    title: 'Docker 化服务',
    desc: '按 langgraph.json 启动 langchain/langgraph-api 容器，端口映射到本机，运行真实图。'
  },
  {
    id: 'local',
    title: '本地 langgraph',
    desc: '直接调用本机已安装的 langgraph CLI（langgraph dev），适合 Python 环境已就绪的 Windows 用户。'
  }
]

export default function Welcome(props: Props): JSX.Element {
  const { settings, status, busy, error, logs } = props

  return (
    <div className="welcome">
      <div className="welcome-card">
        <div className="brand">
          <div className="brand-mark">LG</div>
          <div>
            <h1>LangGraph Studio Win</h1>
            <p>Windows 桌面客户端 · 图可视化 · 线程与 Checkpoint · 状态 Fork · 断点调试</p>
          </div>
          <div className="spacer" />
          <div className="status-pill">
            <span className={`dot ${status?.state ?? 'stopped'}`} />
            {status?.state === 'running' ? '后端运行中' : status?.state === 'starting' ? '启动中' : status?.state === 'error' ? '后端错误' : '未启动'}
          </div>
        </div>

        <p className="subtitle">
          本客户端实现了「桌面端 → 本地 LangGraph API Server → thread/checkpoint 状态 → 图可视化与断点调试」的闭环。
          选择运行模式后打开包含 <span className="mono">langgraph.json</span> 的项目目录即可。
        </p>

        <div className="mode-grid">
          {MODES.map((mode) => (
            <button
              key={mode.id}
              className={`mode-card ${settings.mode === mode.id ? 'active' : ''}`}
              onClick={() => props.onChange({ mode: mode.id })}
            >
              <strong>{mode.title}</strong>
              <span>{mode.desc}</span>
            </button>
          ))}
        </div>

        <div className="grid-2">
          <div>
            <div className="field">
              <label>API 端口</label>
              <input
                type="number"
                min={1024}
                max={65535}
                value={settings.port}
                onChange={(event) => props.onChange({ port: Number(event.target.value) || 2024 })}
              />
            </div>
            <div className="field">
              <label>LangSmith API Key（可选，用于真实 trace）</label>
              <input
                type="password"
                placeholder="lsv2_pt_..."
                value={settings.langsmithApiKey}
                onChange={(event) => props.onChange({ langsmithApiKey: event.target.value })}
              />
            </div>
          </div>
          <div>
            {settings.mode === 'docker' && (
              <div className="field">
                <label>Docker 镜像</label>
                <input
                  value={settings.dockerImage}
                  onChange={(event) => props.onChange({ dockerImage: event.target.value })}
                />
              </div>
            )}
            <div className="field">
              <label>代码变更</label>
              <label className="hint" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  type="checkbox"
                  checked={settings.autoReload}
                  onChange={(event) => props.onChange({ autoReload: event.target.checked })}
                />
                修改 langgraph.json 后自动重启后端
              </label>
            </div>
          </div>
        </div>

        {error && <div className="error">{error}</div>}
        {busy && <div className="hint">{busy}</div>}

        <div className="welcome-actions">
          <button className="btn primary" onClick={props.onOpenProject} disabled={Boolean(busy)}>
            打开项目目录
          </button>
          <button className="btn" onClick={props.onOpenDemo} disabled={Boolean(busy)}>
            使用 Demo 工作区
          </button>
          {settings.lastProject && (
            <button className="btn ghost" onClick={props.onResumeLast} disabled={Boolean(busy)}>
              继续上次：{settings.lastProject}
            </button>
          )}
          <div className="spacer" />
          <span className="hint">仅支持包含 langgraph.json 的目录</span>
        </div>

        {logs.length > 0 && (
          <div className="log-box">
            {logs
              .slice(-40)
              .map((line, index) => `[${line.stream}] ${line.line}`)
              .join('\n')}
          </div>
        )}
      </div>
    </div>
  )
}
