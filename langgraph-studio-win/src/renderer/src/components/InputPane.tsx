import { useState } from 'react'
import type { ProjectInfo } from '../../../shared/types'
import type { RunStatus } from '../lib'

interface InputPaneProps {
  project: ProjectInfo
  inputText: string
  setInputText: (value: string) => void
  configText: string
  setConfigText: (value: string) => void
  stateText: string
  setStateText: (value: string) => void
  configFileText: string
  setConfigFileText: (value: string) => void
  runStatus: RunStatus
  pendingNode: string | null
  interruptBefore: string[]
  interruptAfter: string[]
  selectedCheckpoint: string | null
  busy: string
  onRemoveInterrupt: (kind: 'before' | 'after', node: string) => void
  onRun: () => void
  onResume: () => void
  onStop: () => void
  onFork: () => void
  onReplay: () => void
  onRefreshState: () => void
  onSaveConfig: () => void
  onReloadConfig: () => void
  onOpenCode: () => void
}

export default function InputPane(props: InputPaneProps): JSX.Element {
  const [tab, setTab] = useState<'input' | 'state' | 'project'>('input')
  const running = props.runStatus === 'running'

  return (
    <>
      <div className="tabs">
        <button className={`tab ${tab === 'input' ? 'active' : ''}`} onClick={() => setTab('input')}>
          输入 / 配置
        </button>
        <button className={`tab ${tab === 'state' ? 'active' : ''}`} onClick={() => setTab('state')}>
          状态 / Fork
        </button>
        <button className={`tab ${tab === 'project' ? 'active' : ''}`} onClick={() => setTab('project')}>
          项目配置
        </button>
      </div>

      <div className="pane-body">
        {tab === 'input' && (
          <div className="tab-body">
            <div className="editor-label">
              <span>Input（JSON）</span>
              <span>对应 graph.invoke(input)</span>
            </div>
            <textarea
              className="code-area"
              value={props.inputText}
              onChange={(event) => props.setInputText(event.target.value)}
              spellCheck={false}
            />

            <div className="editor-label">
              <span>Config（JSON）</span>
              <span>configurable / config_schema</span>
            </div>
            <textarea
              className="code-area"
              value={props.configText}
              onChange={(event) => props.setConfigText(event.target.value)}
              spellCheck={false}
            />

            <div className="editor-label">
              <span>断点</span>
              <span>点击左侧节点「前 / 后」添加</span>
            </div>
            <div className="chips">
              {props.interruptBefore.length === 0 && props.interruptAfter.length === 0 && (
                <span className="hint">未设置断点，执行将连续运行</span>
              )}
              {props.interruptBefore.map((node) => (
                <span className="chip before" key={`before-${node}`}>
                  前 · {node}
                  <button
                    className="node-toggle"
                    style={{ marginLeft: 6 }}
                    onClick={() => props.onRemoveInterrupt('before', node)}
                  >
                    ×
                  </button>
                </span>
              ))}
              {props.interruptAfter.map((node) => (
                <span className="chip after" key={`after-${node}`}>
                  后 · {node}
                  <button
                    className="node-toggle"
                    style={{ marginLeft: 6 }}
                    onClick={() => props.onRemoveInterrupt('after', node)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>

            {props.pendingNode && (
              <div className="hint" style={{ color: '#fcd34d' }}>
                执行已中断，待恢复节点：<span className="mono">{props.pendingNode}</span>
              </div>
            )}

            <div className="toolbar">
              <button className="btn primary" onClick={props.onRun} disabled={running}>
                提交运行
              </button>
              {props.runStatus === 'interrupted' && (
                <button className="btn" onClick={props.onResume} disabled={running}>
                  恢复执行
                </button>
              )}
              <button className="btn danger" onClick={props.onStop} disabled={!running}>
                停止
              </button>
              {props.busy && <span className="hint">{props.busy}</span>}
            </div>
          </div>
        )}

        {tab === 'state' && (
          <div className="tab-body">
            <div className="editor-label">
              <span>Thread State（可编辑）</span>
              <span>Fork 会生成新 checkpoint</span>
            </div>
            <textarea
              className="code-area tall"
              value={props.stateText}
              onChange={(event) => props.setStateText(event.target.value)}
              spellCheck={false}
            />
            <div className="hint">
              编辑后点击「Fork 并运行」：客户端先写入新状态（POST /threads/:id/state），再从该状态发起一次新执行，
              等价于 Studio 的状态编辑 + 分支。
            </div>
            <div className="toolbar">
              <button className="btn" onClick={props.onRefreshState}>
                刷新状态
              </button>
              <button className="btn primary" onClick={props.onFork} disabled={running}>
                Fork 并运行
              </button>
              <button className="btn" onClick={props.onReplay} disabled={running || !props.selectedCheckpoint}>
                重放选中 Checkpoint
              </button>
            </div>
            <div className="hint mono">
              selected checkpoint: {props.selectedCheckpoint ?? '（在右侧历史中点击选择）'}
            </div>
          </div>
        )}

        {tab === 'project' && (
          <div className="tab-body">
            <div className="editor-label">
              <span>项目</span>
              <span>{props.project.path}</span>
            </div>
            <div className="toolbar">
              <button className="btn" onClick={props.onOpenCode}>
                在 VS Code 中打开
              </button>
              <button className="btn" onClick={props.onReloadConfig}>
                重新读取 langgraph.json
              </button>
            </div>
            <div className="editor-label">
              <span>langgraph.json</span>
              <span>保存后可重启后端</span>
            </div>
            <textarea
              className="code-area tall"
              value={props.configFileText}
              onChange={(event) => props.setConfigFileText(event.target.value)}
              spellCheck={false}
            />
            <div className="toolbar">
              <button className="btn primary" onClick={props.onSaveConfig} disabled={running}>
                保存并重启后端
              </button>
            </div>
            <div className="hint">
              Docker 模式会重建容器；Local 模式会重启 langgraph dev；Demo 模式仅校验文件。
            </div>
          </div>
        )}
      </div>
    </>
  )
}
