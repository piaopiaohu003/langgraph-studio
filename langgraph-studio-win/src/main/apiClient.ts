import type { ApiResult, StreamEvent } from '../shared/types'

export class ApiClient {
  constructor(private readonly resolvePort: () => number | null) {}

  private baseUrl(): string {
    const port = this.resolvePort()
    if (!port) throw new Error('后端尚未启动')
    return `http://127.0.0.1:${port}`
  }

  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    timeoutMs = 30_000
  ): Promise<ApiResult<T>> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(`${this.baseUrl()}${path}`, {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal
      })
      const text = await response.text()
      let data: unknown = text
      if (text) {
        try {
          data = JSON.parse(text)
        } catch {
          data = text
        }
      }
      if (!response.ok) {
        return { ok: false, status: response.status, error: extractError(data, response.status) }
      }
      return { ok: true, status: response.status, data: data as T }
    } catch (err) {
      return { ok: false, status: 0, error: (err as Error).message }
    } finally {
      clearTimeout(timer)
    }
  }

  async stream(
    path: string,
    body: unknown,
    runId: string,
    onEvent: (event: StreamEvent) => void,
    signal: AbortSignal
  ): Promise<void> {
    const response = await fetch(`${this.baseUrl()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body ?? {}),
      signal
    })

    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => '')
      throw new Error(text || `流式请求失败（HTTP ${response.status}）`)
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    const dispatch = (block: string): void => {
      if (!block.trim()) return
      let event = 'message'
      const dataLines: string[] = []
      for (const rawLine of block.split('\n')) {
        const line = rawLine.trimEnd()
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
      }
      const raw = dataLines.join('\n')
      let data: unknown = raw
      if (raw) {
        try {
          data = JSON.parse(raw)
        } catch {
          data = raw
        }
      }
      onEvent({ runId, event, data })
    }

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let boundary = buffer.indexOf('\n\n')
      while (boundary >= 0) {
        dispatch(buffer.slice(0, boundary))
        buffer = buffer.slice(boundary + 2)
        boundary = buffer.indexOf('\n\n')
      }
    }
    if (buffer.trim()) dispatch(buffer)
  }
}

function extractError(data: unknown, status: number): string {
  if (typeof data === 'string' && data.trim()) return data
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    if (typeof record.detail === 'string') return record.detail
    if (typeof record.error === 'string') return record.error
    return JSON.stringify(record)
  }
  return `HTTP ${status}`
}
