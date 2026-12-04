export type BackendMode = 'demo' | 'docker' | 'local'

export interface Settings {
  mode: BackendMode
  port: number
  dockerImage: string
  langsmithApiKey: string
  autoReload: boolean
  lastProject: string | null
  interruptBefore: string[]
  interruptAfter: string[]
}

export interface ProjectInfo {
  path: string
  name: string
  config: Record<string, unknown>
  graphs: string[]
}

export type BackendState = 'stopped' | 'starting' | 'running' | 'error'

export interface BackendStatus {
  state: BackendState
  mode: BackendMode
  port: number
  message?: string
}

export interface GraphNode {
  id: string
  label: string
  type: string
  description?: string
}

export interface GraphEdge {
  id: string
  source: string
  target: string
  label?: string
  conditional?: boolean
}

export interface GraphData {
  nodes: GraphNode[]
  edges: GraphEdge[]
}

export interface Assistant {
  assistant_id: string
  graph_id: string
  name?: string
  metadata?: Record<string, unknown>
}

export interface ThreadSummary {
  thread_id: string
  created_at?: string
  updated_at?: string
  metadata?: Record<string, unknown>
  values?: unknown
  state?: unknown
}

export interface CheckpointInfo {
  checkpoint_id: string
  thread_id?: string
  ns?: string[]
}

export interface ThreadState {
  values: unknown
  next: string[]
  checkpoint?: CheckpointInfo
  created_at?: string
  parent_checkpoint?: CheckpointInfo
  metadata?: Record<string, unknown>
}

export interface HistoryEntry extends ThreadState {
  step?: number
}

export interface RunPayload {
  assistant_id: string
  input: unknown
  config?: Record<string, unknown>
  stream_mode?: string[]
  interrupt_before?: string[]
  interrupt_after?: string[]
  checkpoint_id?: string | null
  resume?: boolean
}

export interface StreamEvent {
  runId: string
  event: string
  data: unknown
}

export interface ApiResult<T = unknown> {
  ok: boolean
  status: number
  data?: T
  error?: string
}

export interface BackendLogLine {
  stream: 'stdout' | 'stderr' | 'system'
  line: string
  at: number
}

export interface ProjectChange {
  path: string
  event: string
}

export interface StudioApi {
  getSettings(): Promise<Settings>
  saveSettings(patch: Partial<Settings>): Promise<Settings>
  selectProject(): Promise<ProjectInfo | null>
  inspectProject(dir: string): Promise<ProjectInfo>
  createDemoProject(): Promise<ProjectInfo>
  readConfig(dir: string): Promise<{ path: string; text: string; config: Record<string, unknown> }>
  saveConfig(dir: string, text: string): Promise<ProjectInfo>
  openInCode(dir: string): Promise<void>
  startBackend(dir: string): Promise<BackendStatus>
  stopBackend(): Promise<void>
  restartBackend(dir: string): Promise<BackendStatus>
  getBackendStatus(): Promise<BackendStatus>
  apiRequest<T = unknown>(method: string, path: string, body?: unknown): Promise<ApiResult<T>>
  streamStart(runId: string, path: string, body: unknown): Promise<void>
  streamCancel(runId: string): Promise<void>
  onStreamEvent(cb: (event: StreamEvent) => void): () => void
  onBackendLog(cb: (line: BackendLogLine) => void): () => void
  onBackendStatus(cb: (status: BackendStatus) => void): () => void
  onProjectChanged(cb: (change: ProjectChange) => void): () => void
}
