import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

interface Message {
  id: string
  role: string
  content: string
  created_at: string
}

interface HistoryEntry {
  values: { messages: Message[] }
  next: string[]
  checkpoint: { checkpoint_id: string; thread_id: string }
  parent_checkpoint: { checkpoint_id: string } | null
  created_at: string
  step: number
}

interface DemoThread {
  thread_id: string
  created_at: string
  updated_at: string
  values: { messages: Message[] }
  next: string[]
  pending: { index: number; node: string | null } | null
  checkpoint: { checkpoint_id: string; thread_id: string }
  history: HistoryEntry[]
  runs: Map<string, { run_id: string; status: string; created_at: string; node?: string; cancelled: boolean }>
}

interface DemoRun {
  run_id: string
  status: string
  created_at: string
  node?: string
  cancelled: boolean
}

const NODE_LABELS: Record<string, string> = {
  agent: 'agent',
  tools: 'tools'
}

const STEP_SEQUENCE = ['agent', 'tools', 'agent']

function now(): string {
  return new Date().toISOString()
}

function id(prefix: string): string {
  return `${prefix}-${randomUUID()}`
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function cors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization')
  res.setHeader('Access-Control-Expose-Headers', 'Content-Type')
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  cors(res)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    return {}
  }
}

function pushHistory(thread: DemoThread, parent?: string | null): void {
  thread.history.push({
    values: clone(thread.values),
    next: [...thread.next],
    checkpoint: { ...thread.checkpoint },
    parent_checkpoint: parent ? { checkpoint_id: parent } : null,
    created_at: now(),
    step: thread.history.length
  })
}

function createThread(): DemoThread {
  const threadId = id('thread')
  const thread: DemoThread = {
    thread_id: threadId,
    created_at: now(),
    updated_at: now(),
    values: { messages: [] },
    next: [],
    pending: null,
    checkpoint: { checkpoint_id: id('cp'), thread_id: threadId },
    history: [],
    runs: new Map()
  }
  pushHistory(thread)
  return thread
}

function threadSummary(thread: DemoThread): Record<string, unknown> {
  return {
    thread_id: thread.thread_id,
    created_at: thread.created_at,
    updated_at: thread.updated_at,
    metadata: {},
    values: thread.values,
    state: {
      values: thread.values,
      next: thread.next,
      checkpoint: thread.checkpoint
    }
  }
}

function stateOf(thread: DemoThread): Record<string, unknown> {
  return {
    values: thread.values,
    next: thread.next,
    checkpoint: thread.checkpoint,
    created_at: thread.updated_at,
    parent_checkpoint: null,
    metadata: { demo: true }
  }
}

function graphPayload(): Record<string, unknown> {
  return {
    nodes: [
      { id: '__start__', type: '__start__', data: { label: 'start' }, position: { x: 0, y: 0 } },
      { id: 'agent', type: 'default', data: { label: NODE_LABELS.agent }, position: { x: 0, y: 0 } },
      { id: 'tools', type: 'default', data: { label: NODE_LABELS.tools }, position: { x: 0, y: 0 } },
      { id: '__end__', type: '__end__', data: { label: 'end' }, position: { x: 0, y: 0 } }
    ],
    edges: [
      { id: 'e-start', source: '__start__', target: 'agent' },
      { id: 'e-agent-tools', source: 'agent', target: 'tools', conditional: true, data: { label: 'needs tool' } },
      { id: 'e-tools-agent', source: 'tools', target: 'agent' },
      { id: 'e-agent-end', source: 'agent', target: '__end__', conditional: true, data: { label: 'done' } }
    ]
  }
}

function sseHeaders(res: ServerResponse): void {
  cors(res)
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  })
}

function writeEvent(res: ServerResponse, event: string, data: unknown): void {
  if (res.writableEnded) return
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

async function runStream(thread: DemoThread, body: Record<string, unknown>, res: ServerResponse): Promise<void> {
  const run: DemoRun = { run_id: id('run'), status: 'running', created_at: now(), cancelled: false }
  thread.runs.set(run.run_id, run)
  sseHeaders(res)

  const interruptBefore = Array.isArray(body.interrupt_before) ? (body.interrupt_before as string[]) : []
  const interruptAfter = Array.isArray(body.interrupt_after) ? (body.interrupt_after as string[]) : []
  const input = body.input as { messages?: Array<{ role?: string; content?: string }> } | null | undefined
  const resume = body.resume === true
  const replay = typeof body.checkpoint_id === 'string' && body.checkpoint_id.length > 0

  writeEvent(res, 'metadata', { run_id: run.run_id, attempt: 1, demo: true })

  let startIndex = 0
  if (resume && thread.pending) {
    startIndex = thread.pending.index
    writeEvent(res, 'updates', { __resume__: { from: thread.pending.node } })
  } else {
    thread.pending = null
    thread.next = []
    if (replay && thread.history.length > 0) {
      const snapshot = thread.history.find((item) => item.checkpoint.checkpoint_id === body.checkpoint_id) ?? thread.history[0]
      thread.values = clone(snapshot.values)
      writeEvent(res, 'updates', { __replay__: { checkpoint_id: snapshot.checkpoint.checkpoint_id } })
    } else if (input?.messages && input.messages.length > 0) {
      const last = input.messages[input.messages.length - 1]
      thread.values.messages.push({
        id: id('msg'),
        role: last.role ?? 'user',
        content: String(last.content ?? ''),
        created_at: now()
      })
    }
  }

  try {
    for (let i = startIndex; i < STEP_SEQUENCE.length; i += 1) {
      if (run.cancelled) break
      const node = STEP_SEQUENCE[i]

      if (interruptBefore.includes(node)) {
        thread.pending = { index: i, node }
        thread.next = [node]
        thread.updated_at = now()
        run.status = 'interrupted'
        run.node = node
        pushHistory(thread)
        writeEvent(res, 'interrupt', { node, values: thread.values, next: thread.next })
        writeEvent(res, 'end', { run_id: run.run_id, status: 'interrupted' })
        res.end()
        return
      }

      thread.next = [node]
      run.node = node
      writeEvent(res, 'metadata', { run_id: run.run_id, langgraph_node: node, langgraph_step: i + 1 })
      writeEvent(res, 'updates', { [node]: { demo_step: i + 1, status: 'running' } })
      await sleep(450)
      if (run.cancelled) break

      thread.values.messages.push({
        id: id('msg'),
        role: 'assistant',
        content: `[${node}] demo output for step ${i + 1}`,
        created_at: now()
      })
      writeEvent(res, 'values', thread.values)
      thread.next = []

      if (interruptAfter.includes(node)) {
        const nextNode = STEP_SEQUENCE[i + 1] ?? null
        thread.pending = { index: i + 1, node: nextNode }
        thread.next = nextNode ? [nextNode] : []
        thread.updated_at = now()
        run.status = 'interrupted'
        pushHistory(thread)
        writeEvent(res, 'interrupt', { node, after: true, values: thread.values, next: thread.next })
        writeEvent(res, 'end', { run_id: run.run_id, status: 'interrupted' })
        res.end()
        return
      }
    }

    if (run.cancelled) {
      run.status = 'cancelled'
      thread.next = []
      thread.updated_at = now()
      writeEvent(res, 'end', { run_id: run.run_id, status: 'cancelled' })
      res.end()
      return
    }

    thread.pending = null
    thread.next = []
    thread.checkpoint = { checkpoint_id: id('cp'), thread_id: thread.thread_id }
    thread.values.messages.push({
      id: id('msg'),
      role: 'assistant',
      content: 'Demo run finished. Switch to docker/local mode to run your real LangGraph app.',
      created_at: now()
    })
    thread.updated_at = now()
    run.status = 'success'
    pushHistory(thread)
    writeEvent(res, 'values', thread.values)
    writeEvent(res, 'end', { run_id: run.run_id, status: 'success' })
    res.end()
  } catch (err) {
    run.status = 'error'
    writeEvent(res, 'error', { message: (err as Error).message })
    writeEvent(res, 'end', { run_id: run.run_id, status: 'error' })
    res.end()
  }
}

export interface DemoServerHandle {
  server: Server
  port: number
  close: () => Promise<void>
}

export async function createDemoServer(preferredPort: number): Promise<DemoServerHandle> {
  const threads = new Map<string, DemoThread>()

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const method = req.method ?? 'GET'
    const parts = url.pathname.split('/').filter(Boolean)

    if (method === 'OPTIONS') {
      cors(res)
      res.writeHead(204)
      res.end()
      return
    }

    try {
      if (url.pathname === '/ok') {
        sendJson(res, 200, { ok: true })
        return
      }

      if (url.pathname === '/assistants' || url.pathname === '/assistants/search') {
        const body = method === 'POST' ? await readBody(req) : {}
        const limit = Number(body.limit ?? 100)
        sendJson(res, 200, [
          {
            assistant_id: 'agent',
            graph_id: 'agent',
            name: 'agent',
            metadata: { created_by: 'demo', limit },
            config: {},
            created_at: now(),
            updated_at: now()
          }
        ])
        return
      }

      if (parts[0] === 'assistants' && parts.length === 2) {
        sendJson(res, 200, {
          assistant_id: parts[1],
          graph_id: parts[1],
          name: parts[1],
          metadata: { created_by: 'demo' },
          config: {}
        })
        return
      }

      if (parts[0] === 'assistants' && parts[2] === 'graph') {
        sendJson(res, 200, graphPayload())
        return
      }

      if (url.pathname === '/threads' && method === 'POST') {
        await readBody(req)
        const thread = createThread()
        threads.set(thread.thread_id, thread)
        sendJson(res, 200, threadSummary(thread))
        return
      }

      if (url.pathname === '/threads/search' && method === 'POST') {
        const body = await readBody(req)
        const limit = Number(body.limit ?? 50)
        const offset = Number(body.offset ?? 0)
        const items = [...threads.values()]
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
          .slice(offset, offset + limit)
          .map(threadSummary)
        sendJson(res, 200, items)
        return
      }

      if (parts[0] === 'threads' && parts.length >= 2) {
        const thread = threads.get(parts[1])
        if (!thread) {
          sendJson(res, 404, { detail: 'Thread not found' })
          return
        }

        if (parts.length === 2 && method === 'GET') {
          sendJson(res, 200, threadSummary(thread))
          return
        }
        if (parts.length === 2 && method === 'DELETE') {
          threads.delete(thread.thread_id)
          sendJson(res, 200, {})
          return
        }

        if (parts[2] === 'state' && method === 'GET') {
          sendJson(res, 200, stateOf(thread))
          return
        }

        if (parts[2] === 'state' && method === 'POST') {
          const body = await readBody(req)
          const values = (body.values ?? {}) as Record<string, unknown>
          const parent = typeof body.checkpoint_id === 'string' ? body.checkpoint_id : null
          thread.values = { ...thread.values, ...(values as unknown as { messages: Message[] }) }
          thread.next = []
          thread.pending = null
          thread.checkpoint = { checkpoint_id: id('cp'), thread_id: thread.thread_id }
          thread.updated_at = now()
          pushHistory(thread, parent)
          sendJson(res, 200, {
            checkpoint: thread.checkpoint,
            values: thread.values,
            next: thread.next,
            metadata: { as_node: body.as_node ?? null, fork: true }
          })
          return
        }

        if (parts[2] === 'history' && method === 'GET') {
          const items = [...thread.history].reverse()
          sendJson(res, 200, items)
          return
        }

        if (parts[2] === 'runs' && parts[3] === 'stream' && method === 'POST') {
          const body = await readBody(req)
          await runStream(thread, body, res)
          return
        }

        if (parts[2] === 'runs' && parts.length === 4 && method === 'GET') {
          const run = thread.runs.get(parts[3])
          if (!run) {
            sendJson(res, 404, { detail: 'Run not found' })
            return
          }
          sendJson(res, 200, { run_id: run.run_id, status: run.status, created_at: run.created_at, metadata: {} })
          return
        }

        if (parts[2] === 'runs' && parts[4] === 'cancel' && method === 'POST') {
          const run = thread.runs.get(parts[3])
          if (run) run.cancelled = true
          sendJson(res, 200, { ok: true })
          return
        }
      }

      sendJson(res, 404, { detail: `No demo route for ${method} ${url.pathname}` })
    } catch (err) {
      sendJson(res, 500, { detail: (err as Error).message })
    }
  })

  const port = await listenWithFallback(server, preferredPort)
  return {
    server,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections?.()
      })
  }
}

function listenWithFallback(server: Server, preferredPort: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let attempt = 0
    const tryListen = (port: number): void => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && attempt < 10) {
          attempt += 1
          tryListen(port + 1)
        } else {
          reject(err)
        }
      })
      server.listen(port, '127.0.0.1', () => {
        const address = server.address() as AddressInfo
        resolve(address.port)
      })
    }
    tryListen(preferredPort)
  })
}
