import type { Assistant, GraphData, GraphEdge, GraphNode, StudioApi, ThreadSummary } from '../../shared/types'

export const api: StudioApi = window.studioApi

export type RunStatus = 'idle' | 'running' | 'interrupted' | 'error'

export interface RunEvent {
  id: string
  at: number
  event: string
  data: unknown
}

export async function getJson<T>(path: string): Promise<T> {
  const result = await api.apiRequest<T>('GET', path)
  if (!result.ok) throw new Error(result.error ?? `GET ${path} 失败`)
  return result.data as T
}

export async function postJson<T>(path: string, body: unknown): Promise<T> {
  const result = await api.apiRequest<T>('POST', path, body)
  if (!result.ok) throw new Error(result.error ?? `POST ${path} 失败`)
  return result.data as T
}

export async function loadAssistants(): Promise<Assistant[]> {
  try {
    const items = await postJson<Assistant[]>('/assistants/search', { limit: 50 })
    return Array.isArray(items) ? items : []
  } catch {
    const items = await getJson<Assistant[]>('/assistants')
    return Array.isArray(items) ? items : []
  }
}

export async function loadThreads(): Promise<ThreadSummary[]> {
  try {
    const items = await postJson<ThreadSummary[]>('/threads/search', { limit: 50, offset: 0 })
    return Array.isArray(items) ? items : []
  } catch {
    return []
  }
}

interface RawNode {
  id?: string
  type?: string
  label?: string
  data?: { label?: string }
}

interface RawEdge {
  id?: string
  source?: string
  target?: string
  label?: string
  conditional?: boolean
  data?: { label?: string; conditional?: boolean }
}

export function normalizeGraph(raw: unknown): GraphData {
  const source = (raw ?? {}) as { nodes?: RawNode[]; edges?: RawEdge[] }
  const rawNodes = Array.isArray(source.nodes) ? source.nodes : []
  const nodes: GraphNode[] = rawNodes
    .filter((node) => Boolean(node?.id))
    .filter((node) => !String(node.id).startsWith('__start') && !String(node.id).startsWith('__end'))
    .map((node) => ({
      id: String(node.id),
      label: node.data?.label ?? node.label ?? String(node.id),
      type: node.type ?? 'default'
    }))

  const ids = new Set(nodes.map((node) => node.id))
  const rawEdges = Array.isArray(source.edges) ? source.edges : []
  const edges: GraphEdge[] = rawEdges
    .filter((edge) => edge?.source && edge?.target)
    .filter((edge) => ids.has(String(edge.source)) && ids.has(String(edge.target)))
    .map((edge) => ({
      id: edge.id ?? `${edge.source}-${edge.target}`,
      source: String(edge.source),
      target: String(edge.target),
      label: edge.label ?? edge.data?.label,
      conditional: Boolean(edge.conditional ?? edge.data?.conditional)
    }))

  return { nodes, edges }
}

export type ParseResult = { ok: true; value: unknown } | { ok: false; error: string }

export function parseJson(text: string): ParseResult {
  if (!text.trim()) return { ok: true, value: {} }
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}

export function layoutGraph(graph: GraphData): Record<string, { x: number; y: number }> {
  const ids = new Set(graph.nodes.map((node) => node.id))
  const adjacency = new Map<string, string[]>()
  const indegree = new Map<string, number>()
  for (const node of graph.nodes) {
    adjacency.set(node.id, [])
    indegree.set(node.id, 0)
  }
  for (const edge of graph.edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) continue
    adjacency.get(edge.source)?.push(edge.target)
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1)
  }

  let roots = graph.nodes.filter((node) => (indegree.get(node.id) ?? 0) === 0).map((node) => node.id)
  if (roots.length === 0 && graph.nodes.length > 0) roots = [graph.nodes[0].id]

  const level = new Map<string, number>()
  const queue: string[] = []
  for (const root of roots) {
    level.set(root, 0)
    queue.push(root)
  }
  while (queue.length > 0) {
    const current = queue.shift() as string
    const currentLevel = level.get(current) ?? 0
    for (const next of adjacency.get(current) ?? []) {
      if (!level.has(next)) {
        level.set(next, currentLevel + 1)
        queue.push(next)
      }
    }
  }

  const groups = new Map<number, string[]>()
  for (const node of graph.nodes) {
    const l = level.get(node.id) ?? 0
    const bucket = groups.get(l) ?? []
    bucket.push(node.id)
    groups.set(l, bucket)
  }

  const positions: Record<string, { x: number; y: number }> = {}
  for (const [l, bucket] of groups) {
    bucket.forEach((nodeId, index) => {
      positions[nodeId] = { x: 80 + l * 250, y: 70 + index * 120 }
    })
  }
  return positions
}

export function preview(value: unknown, max = 200): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  if (!text) return ''
  return text.length > max ? `${text.slice(0, max)}…` : text
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
