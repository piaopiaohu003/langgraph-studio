import { useMemo } from 'react'
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps
} from '@xyflow/react'
import type { GraphData } from '../../../shared/types'
import { layoutGraph } from '../lib'

interface GraphPaneProps {
  graph: GraphData
  activeNode: string | null
  interruptBefore: string[]
  interruptAfter: string[]
  onToggleBefore: (node: string) => void
  onToggleAfter: (node: string) => void
}

interface StudioNodeData extends Record<string, unknown> {
  label: string
  active: boolean
  before: boolean
  after: boolean
  onToggleBefore: () => void
  onToggleAfter: () => void
}

type StudioNode = Node<StudioNodeData, 'studio'>

function StudioNodeView({ data }: NodeProps<StudioNode>): JSX.Element {
  return (
    <div className={`studio-node ${data.active ? 'active' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <div className="node-label">{data.label}</div>
      <div className="node-flags">
        {data.before && <span className="node-flag before">前断点</span>}
        {data.after && <span className="node-flag after">后断点</span>}
      </div>
      <div className="node-actions">
        <button
          className={`node-toggle ${data.before ? 'on' : ''}`}
          onClick={(event) => {
            event.stopPropagation()
            data.onToggleBefore()
          }}
          title="节点执行前中断"
        >
          前
        </button>
        <button
          className={`node-toggle ${data.after ? 'on' : ''}`}
          onClick={(event) => {
            event.stopPropagation()
            data.onToggleAfter()
          }}
          title="节点执行后中断"
        >
          后
        </button>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  )
}

const nodeTypes = { studio: StudioNodeView }

export default function GraphPane(props: GraphPaneProps): JSX.Element {
  const { graph, activeNode, interruptBefore, interruptAfter, onToggleBefore, onToggleAfter } = props

  const positions = useMemo(() => layoutGraph(graph), [graph])

  const nodes = useMemo<StudioNode[]>(
    () =>
      graph.nodes.map((node) => ({
        id: node.id,
        type: 'studio',
        position: positions[node.id] ?? { x: 0, y: 0 },
        data: {
          label: node.label,
          active: activeNode === node.id,
          before: interruptBefore.includes(node.id),
          after: interruptAfter.includes(node.id),
          onToggleBefore: () => onToggleBefore(node.id),
          onToggleAfter: () => onToggleAfter(node.id)
        }
      })),
    [graph, positions, activeNode, interruptBefore, interruptAfter, onToggleBefore, onToggleAfter]
  )

  const edges = useMemo<Edge[]>(
    () =>
      graph.edges.map((edge) => {
        const related = activeNode !== null && (edge.source === activeNode || edge.target === activeNode)
        return {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          label: edge.label,
          type: 'smoothstep',
          animated: related,
          markerEnd: { type: MarkerType.ArrowClosed, color: related ? '#38bdf8' : '#475569' },
          style: { stroke: related ? '#38bdf8' : '#334155', strokeWidth: related ? 2 : 1.4 },
          labelStyle: { fill: '#94a3b8', fontSize: 10 },
          labelBgStyle: { fill: '#0b0f17', fillOpacity: 0.8 }
        }
      }),
    [graph, activeNode]
  )

  return (
    <div className="graph-shell">
      {graph.nodes.length === 0 ? (
        <div className="empty">图结构为空：请确认 langgraph.json 的 graphs 配置与 assistant 可用。</div>
      ) : (
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          minZoom={0.3}
          maxZoom={1.6}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          proOptions={{ hideAttribution: true }}
        >
          <Background color="#1f2937" gap={22} />
          <Controls showInteractive={false} />
        </ReactFlow>
      )}
      <div className="graph-hint">点击节点上的「前 / 后」设置执行断点</div>
    </div>
  )
}
