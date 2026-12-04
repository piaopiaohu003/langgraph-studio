import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  Assistant,
  BackendStatus,
  GraphData,
  HistoryEntry,
  ProjectInfo,
  RunPayload,
  Settings,
  StreamEvent,
  ThreadState,
  ThreadSummary
} from '../../../shared/types'
import {
  api,
  errorMessage,
  getJson,
  loadAssistants,
  loadThreads,
  normalizeGraph,
  parseJson,
  postJson,
  type RunEvent,
  type RunStatus
} from '../lib'
import GraphPane from './GraphPane'
import InputPane from './InputPane'
import ThreadPane from './ThreadPane'

interface StudioProps {
  project: ProjectInfo
  settings: Settings
  status: BackendStatus | null
  onSettings: (patch: Partial<Settings>) => Promise<void>
  onChangeProject: () => Promise<void>
}

const DEFAULT_INPUT = '{\n  "messages": [\n    { "role": "user", "content": "hello" }\n  ]\n}'

export default function Studio(props: StudioProps): JSX.Element {
  const { project, status } = props

  const [assistants, setAssistants] = useState<Assistant[]>([])
  const [assistantId, setAssistantId] = useState('')
  const [graph, setGraph] = useState<GraphData>({ nodes: [], edges: [] })
  const [threads, setThreads] = useState<ThreadSummary[]>([])
  const [threadId, setThreadId] = useState<string | null>(null)
  const [threadState, setThreadState] = useState<ThreadState | null>(null)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [selectedCheckpoint, setSelectedCheckpoint] = useState<string | null>(null)

  const [events, setEvents] = useState<RunEvent[]>([])
  const [runStatus, setRunStatus] = useState<RunStatus>('idle')
  const [activeNode, setActiveNode] = useState<string | null>(null)
  const [pendingNode, setPendingNode] = useState<string | null>(null)

  const [interruptBefore, setInterruptBefore] = useState<string[]>(props.settings.interruptBefore ?? [])
  const [interruptAfter, setInterruptAfter] = useState<string[]>(props.settings.interruptAfter ?? [])

  const [inputText, setInputText] = useState(DEFAULT_INPUT)
  const [configText, setConfigText] = useState('{}')
  const [stateText, setStateText] = useState('{}')
  const [configFileText, setConfigFileText] = useState('')

  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [toast, setToast] = useState('')

  const runRef = useRef<{ id: string; threadId: string } | null>(null)
  const threadIdRef = useRef<string | null>(null)

  useEffect(() => {
    threadIdRef.current = threadId
  }, [threadId])

  const refreshThread = useCallback(async (id: string, syncEditor = true): Promise<void> => {
    try {
      const [state, entries] = await Promise.all([
        getJson<ThreadState>(`/threads/${id}/state`),
        getJson<HistoryEntry[]>(`/threads/${id}/history`).catch(() => [] as HistoryEntry[])
      ])
      setThreadState(state)
      setHistory(Array.isArray(entries) ? entries : [])
      if (syncEditor && state?.values !== undefined) {
        setStateText(JSON.stringify(state.values, null, 2))
      }
      setSelectedCheckpoint((previous) => previous ?? state?.checkpoint?.checkpoint_id ?? null)
    } catch {
      // 新线程可能还没有 state，忽略
    }
  }, [])

  const refreshThreads = useCallback(async (select?: string): Promise<void> => {
    const list = await loadThreads()
    setThreads(list)
    if (select) setThreadId(select)
  }, [])

  const loadConfigFile = useCallback(async (): Promise<void> => {
    try {
      const result = await api.readConfig(project.path)
      setConfigFileText(result.text)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [project.path])

  const boot = useCallback(async (): Promise<void> => {
    setError('')
    setBusy('正在读取图列表…')
    try {
      const list = await loadAssistants()
      setAssistants(list)
      if (list.length === 0) {
        setError('后端没有返回 assistant，请检查 langgraph.json / 后端日志。')
        return
      }
      setAssistantId((previous) =>
        list.some((assistant) => assistant.assistant_id === previous) ? previous : list[0].assistant_id
      )
      const threadList = await loadThreads()
      if (threadList.length === 0) {
        try {
          const created = await postJson<ThreadSummary>('/threads', {})
          setThreads([created])
          setThreadId(created.thread_id)
        } catch {
          setThreads([])
          setThreadId(null)
        }
      } else {
        setThreads(threadList)
        setThreadId((previous) =>
          previous && threadList.some((thread) => thread.thread_id === previous)
            ? previous
            : threadList[0]?.thread_id ?? null
        )
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }, [])

  useEffect(() => {
    void boot()
    void loadConfigFile()
  }, [boot, loadConfigFile])

  useEffect(() => {
    if (!assistantId) return
    let cancelled = false
    void (async () => {
      try {
        const raw = await getJson(`/assistants/${encodeURIComponent(assistantId)}/graph`)
        let normalized = normalizeGraph(raw)
        if (normalized.nodes.length === 0) normalized = fallbackGraph(project.graphs)
        if (!cancelled) setGraph(normalized)
      } catch (err) {
        if (!cancelled) {
          setGraph(fallbackGraph(project.graphs))
          setError(`加载图结构失败：${errorMessage(err)}`)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [assistantId, project.graphs])

  useEffect(() => {
    if (!threadId) {
      setThreadState(null)
      setHistory([])
      return
    }
    setRunStatus('idle')
    setEvents([])
    setActiveNode(null)
    setPendingNode(null)
    setSelectedCheckpoint(null)
    void refreshThread(threadId)
  }, [threadId, refreshThread])

  useEffect(() => {
    const off = api.onStreamEvent((event: StreamEvent) => {
      const run = runRef.current
      if (!run || run.id !== event.runId) return

      setEvents((previous) => [
        ...previous.slice(-399),
        {
          id: `${event.runId}-${Date.now()}-${Math.random()}`,
          at: Date.now(),
          event: event.event,
          data: event.data
        }
      ])

      const data = event.data as Record<string, unknown> | null
      switch (event.event) {
        case 'metadata': {
          const node = data?.langgraph_node
          if (typeof node === 'string') setActiveNode(node)
          break
        }
        case 'updates': {
          if (data && typeof data === 'object') {
            const key = Object.keys(data).find((item) => !item.startsWith('__'))
            if (key) setActiveNode(key)
          }
          break
        }
        case 'interrupt': {
          const node = data?.node
          setRunStatus('interrupted')
          if (typeof node === 'string') {
            setPendingNode(node)
            setActiveNode(node)
          }
          break
        }
        case 'values': {
          setThreadState((previous) => ({
            values: event.data,
            next: [],
            checkpoint: previous?.checkpoint
          }))
          break
        }
        case 'error': {
          setRunStatus('error')
          setError(typeof data?.message === 'string' ? data.message : '运行出错')
          break
        }
        case 'end': {
          const finalStatus = data?.status
          if (finalStatus === 'interrupted') {
            setRunStatus('interrupted')
          } else if (finalStatus === 'error') {
            setRunStatus('error')
          } else {
            setRunStatus('idle')
            setActiveNode(null)
            setPendingNode(null)
          }
          void refreshThread(run.threadId, true)
          break
        }
        default:
          break
      }
    })
    return off
  }, [refreshThread])

  useEffect(() => {
    return () => {
      const run = runRef.current
      if (run) void api.streamCancel(run.id)
    }
  }, [])

  useEffect(() => {
    const off = api.onProjectChanged((change) => {
      if (change.path.endsWith('langgraph.json')) {
        setToast('检测到 langgraph.json 变更，后端将按设置自动重启')
      } else {
        setToast('检测到代码变更，LangGraph 将热重载相关节点')
      }
      window.setTimeout(() => setToast(''), 3200)
    })
    return off
  }, [])

  useEffect(() => {
    if (!error) return
    const timer = window.setTimeout(() => setError(''), 8000)
    return () => window.clearTimeout(timer)
  }, [error])

  function persistInterrupts(before: string[], after: string[]): void {
    setInterruptBefore(before)
    setInterruptAfter(after)
    void props.onSettings({ interruptBefore: before, interruptAfter: after })
  }

  function toggleBefore(node: string): void {
    const before = interruptBefore.includes(node)
      ? interruptBefore.filter((item) => item !== node)
      : [...interruptBefore, node]
    persistInterrupts(before, interruptAfter)
  }

  function toggleAfter(node: string): void {
    const after = interruptAfter.includes(node)
      ? interruptAfter.filter((item) => item !== node)
      : [...interruptAfter, node]
    persistInterrupts(interruptBefore, after)
  }

  function removeInterrupt(kind: 'before' | 'after', node: string): void {
    if (kind === 'before') {
      persistInterrupts(interruptBefore.filter((item) => item !== node), interruptAfter)
    } else {
      persistInterrupts(interruptBefore, interruptAfter.filter((item) => item !== node))
    }
  }

  async function run(kind: 'new' | 'resume' | 'replay' | 'fork', checkpointId?: string | null): Promise<void> {
    if (!assistantId) {
      setError('尚未选择 assistant')
      return
    }
    if (runStatus === 'running') return

    const inputParsed = parseJson(inputText)
    const configParsed = parseJson(configText)
    if (kind === 'new' && !inputParsed.ok) {
      setError(`Input JSON 非法：${inputParsed.error}`)
      return
    }
    if (!configParsed.ok) {
      setError(`Config JSON 非法：${configParsed.error}`)
      return
    }

    setError('')
    const inputValue = inputParsed.ok ? inputParsed.value : null
    try {
      let activeThread = threadIdRef.current
      if (!activeThread) {
        const created = await postJson<{ thread_id: string }>('/threads', {})
        activeThread = created.thread_id
        await refreshThreads(activeThread)
      }

      const runId = crypto.randomUUID()
      runRef.current = { id: runId, threadId: activeThread }
      setRunStatus('running')
      setEvents([])
      setActiveNode(null)
      setPendingNode(null)
      setSelectedCheckpoint(null)

      const body: RunPayload = {
        assistant_id: assistantId,
        input: kind === 'new' ? inputValue : null,
        config: (configParsed.value ?? {}) as Record<string, unknown>,
        stream_mode: ['updates', 'values'],
        interrupt_before: interruptBefore,
        interrupt_after: interruptAfter,
        checkpoint_id: checkpointId ?? null,
        resume: kind === 'resume'
      }

      await api.streamStart(runId, `/threads/${activeThread}/runs/stream`, body)
    } catch (err) {
      setRunStatus('error')
      setError(errorMessage(err))
    }
  }

  async function cancelActiveRun(): Promise<void> {
    const run = runRef.current
    if (!run) return
    runRef.current = null
    await api.streamCancel(run.id)
  }

  async function newThread(): Promise<void> {
    await cancelActiveRun()
    setBusy('创建线程…')
    try {
      const created = await postJson<{ thread_id: string }>('/threads', {})
      await refreshThreads(created.thread_id)
      setEvents([])
      setRunStatus('idle')
      setError('')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  async function stopRun(): Promise<void> {
    await cancelActiveRun()
    setRunStatus('idle')
    setActiveNode(null)
  }

  async function fork(): Promise<void> {
    if (!threadId || !threadState) {
      setError('请先选择线程')
      return
    }
    const parsed = parseJson(stateText)
    if (!parsed.ok) {
      setError(`State JSON 非法：${parsed.error}`)
      return
    }
    setBusy('写入状态并分叉…')
    try {
      await postJson(`/threads/${threadId}/state`, {
        values: parsed.value,
        checkpoint_id: threadState.checkpoint?.checkpoint_id ?? null,
        as_node: null
      })
      await refreshThread(threadId, false)
      await run('fork')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  async function saveConfig(): Promise<void> {
    const parsed = parseJson(configFileText)
    if (!parsed.ok) {
      setError(`langgraph.json 非法：${parsed.error}`)
      return
    }
    setBusy('保存配置并重启后端…')
    try {
      await api.saveConfig(project.path, configFileText)
      await api.restartBackend(project.path)
      setToast('langgraph.json 已保存，后端已重启')
      await boot()
      await loadConfigFile()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  const statusText =
    status?.state === 'running'
      ? '后端运行中'
      : status?.state === 'starting'
        ? '启动中'
        : status?.state === 'error'
          ? '后端错误'
          : '未启动'

  return (
    <div className="studio">
      <div className="topbar">
        <div className="brand-mini">
          <span className="brand-dot" />
          LangGraph Studio Win
        </div>
        <span className="project-chip" title={project.path}>
          {project.path}
        </span>
        <select
          className="select"
          value={assistantId}
          onChange={(event) => setAssistantId(event.target.value)}
        >
          {assistants.map((assistant) => (
            <option key={assistant.assistant_id} value={assistant.assistant_id}>
              {assistant.graph_id || assistant.assistant_id}
            </option>
          ))}
        </select>
        <span className="status-pill">
          <span className={`dot ${status?.state ?? 'stopped'}`} />
          {statusText}
        </span>
        <div className="spacer" />
        <button className="btn ghost" onClick={() => void api.openInCode(project.path)}>
          在 VS Code 打开
        </button>
        <button className="btn ghost" onClick={() => void props.onChangeProject()}>
          切换项目
        </button>
      </div>

      <div className="workspace">
        <div className="pane">
          <div className="pane-header">
            <span className="pane-title">Graph</span>
            <span className="hint">
              {graph.nodes.length} 节点 / {graph.edges.length} 边
            </span>
            <div className="spacer" />
            <button className="btn small" onClick={() => void newThread()}>
              + 新线程
            </button>
          </div>
          <div className="pane-body">
            <GraphPane
              graph={graph}
              activeNode={activeNode}
              interruptBefore={interruptBefore}
              interruptAfter={interruptAfter}
              onToggleBefore={toggleBefore}
              onToggleAfter={toggleAfter}
            />
          </div>
        </div>

        <div className="pane">
          <div className="pane-header">
            <span className="pane-title">运行</span>
            <span className="hint mono">{assistantId || '—'}</span>
            <div className="spacer" />
            <span className={`run-status ${runStatus}`}>
              {runStatus === 'running'
                ? '运行中'
                : runStatus === 'interrupted'
                  ? '已中断'
                  : runStatus === 'error'
                    ? '错误'
                    : '空闲'}
            </span>
          </div>
          <InputPane
            project={project}
            inputText={inputText}
            setInputText={setInputText}
            configText={configText}
            setConfigText={setConfigText}
            stateText={stateText}
            setStateText={setStateText}
            configFileText={configFileText}
            setConfigFileText={setConfigFileText}
            runStatus={runStatus}
            pendingNode={pendingNode}
            interruptBefore={interruptBefore}
            interruptAfter={interruptAfter}
            selectedCheckpoint={selectedCheckpoint}
            busy={busy}
            onRemoveInterrupt={removeInterrupt}
            onRun={() => void run('new')}
            onResume={() => void run('resume')}
            onStop={() => void stopRun()}
            onFork={() => void fork()}
            onReplay={() => void run('replay', selectedCheckpoint)}
            onRefreshState={() => threadId && void refreshThread(threadId)}
            onSaveConfig={() => void saveConfig()}
            onReloadConfig={() => void loadConfigFile()}
            onOpenCode={() => void api.openInCode(project.path)}
          />
        </div>

        <div className="pane">
          <ThreadPane
            threads={threads}
            threadId={threadId}
            runStatus={runStatus}
            pendingNode={pendingNode}
            history={history}
            selectedCheckpoint={selectedCheckpoint}
            events={events}
            onSelectThread={(id) => {
              if (id === threadId) return
              void cancelActiveRun()
              setRunStatus('idle')
              setThreadId(id)
            }}
            onNewThread={() => void newThread()}
            onSelectCheckpoint={(id) => setSelectedCheckpoint(id)}
          />
        </div>
      </div>

      {error && (
        <div className="error" style={{ position: 'fixed', left: 16, bottom: 16, zIndex: 60, maxWidth: 560 }}>
          {error}
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}

function fallbackGraph(graphNames: string[]): GraphData {
  const nodes = graphNames.map((name) => ({ id: name, label: name, type: 'default' }))
  const edges = nodes.slice(0, -1).map((node, index) => ({
    id: `${node.id}-${nodes[index + 1].id}`,
    source: node.id,
    target: nodes[index + 1].id
  }))
  return { nodes, edges }
}
