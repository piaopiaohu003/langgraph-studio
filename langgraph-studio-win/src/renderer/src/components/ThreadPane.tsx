import type { HistoryEntry } from '../../../shared/types'
import type { RunStatus, RunEvent } from '../lib'
import { preview } from '../lib'

interface ThreadPaneProps {
  threads: Array<{ thread_id: string; updated_at?: string }>
  threadId: string | null
  runStatus: RunStatus
  pendingNode: string | null
  history: HistoryEntry[]
  selectedCheckpoint: string | null
  events: RunEvent[]
  onSelectThread: (threadId: string) => void
  onNewThread: () => void
  onSelectCheckpoint: (checkpointId: string) => void
}

function statusLabel(status: RunStatus): string {
  if (status === 'running') return '运行中'
  if (status === 'interrupted') return '已中断'
  if (status === 'error') return '错误'
  return '空闲'
}

export default function ThreadPane(props: ThreadPaneProps): JSX.Element {
  return (
    <>
      <div className="pane-header">
        <span className="pane-title">Threads</span>
        <span className={`run-status ${props.runStatus}`}>{statusLabel(props.runStatus)}</span>
        <div className="spacer" />
        <button className="btn small" onClick={props.onNewThread}>
          + 新线程
        </button>
      </div>

      <div className="thread-list">
        {props.threads.length === 0 && <div className="empty">暂无线程</div>}
        {props.threads.map((thread) => (
          <div
            key={thread.thread_id}
            className={`thread-item ${props.threadId === thread.thread_id ? 'active' : ''}`}
            onClick={() => props.onSelectThread(thread.thread_id)}
            title={thread.thread_id}
          >
            <span className="thread-id">{thread.thread_id}</span>
            <span>{thread.updated_at ? new Date(thread.updated_at).toLocaleTimeString() : ''}</span>
          </div>
        ))}
      </div>

      <div className="section-title">
        Checkpoint 历史
        {props.pendingNode && <span style={{ color: '#fcd34d' }}> · 待恢复：{props.pendingNode}</span>}
      </div>
      <div className="pane-body" style={{ flex: '0 0 32%', minHeight: 120 }}>
        {props.history.length === 0 && <div className="empty">暂无 checkpoint</div>}
        {props.history.map((entry, index) => {
          const checkpointId = entry.checkpoint?.checkpoint_id ?? `step-${index}`
          return (
            <div
              key={`${checkpointId}-${index}`}
              className={`history-item ${props.selectedCheckpoint === checkpointId ? 'active' : ''}`}
              onClick={() => props.onSelectCheckpoint(checkpointId)}
            >
              <span className="history-cp">{checkpointId}</span>
              <div className="history-meta">
                step {entry.step ?? index} · next: {entry.next?.join(', ') || '—'}
              </div>
            </div>
          )
        })}
      </div>

      <div className="section-title">运行事件</div>
      <div className="pane-body events" style={{ flex: 1 }}>
        {props.events.length === 0 && <div className="empty">提交运行后，SSE 事件会实时显示在这里</div>}
        {props.events.map((event) => (
          <div className="event-item" key={event.id}>
            <span className={`event-type ${event.event}`}>{event.event}</span>
            <span className="event-data">{preview(event.data, 320)}</span>
          </div>
        ))}
      </div>
    </>
  )
}
