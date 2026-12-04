import { promises as fs } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { ProjectInfo } from '../shared/types'

export async function inspectProject(dir: string): Promise<ProjectInfo> {
  const projectPath = resolve(dir)
  const configPath = join(projectPath, 'langgraph.json')
  let raw: string
  try {
    raw = await fs.readFile(configPath, 'utf8')
  } catch {
    throw new Error(`未找到 langgraph.json：${configPath}`)
  }

  let config: Record<string, unknown>
  try {
    config = JSON.parse(raw) as Record<string, unknown>
  } catch (err) {
    throw new Error(`langgraph.json 不是合法 JSON：${(err as Error).message}`)
  }

  const graphs = config.graphs
  if (!graphs || typeof graphs !== 'object' || Array.isArray(graphs) || Object.keys(graphs).length === 0) {
    throw new Error('langgraph.json 中缺少非空的 "graphs" 配置')
  }

  return {
    path: projectPath,
    name: basename(projectPath),
    config,
    graphs: Object.keys(graphs as Record<string, unknown>)
  }
}

export async function readProjectConfig(dir: string): Promise<{ path: string; text: string; config: Record<string, unknown> }> {
  const configPath = join(resolve(dir), 'langgraph.json')
  const text = await fs.readFile(configPath, 'utf8')
  return { path: configPath, text, config: JSON.parse(text) as Record<string, unknown> }
}

export async function writeProjectConfig(dir: string, text: string): Promise<ProjectInfo> {
  const parsed = JSON.parse(text) as Record<string, unknown>
  const configPath = join(resolve(dir), 'langgraph.json')
  await fs.writeFile(configPath, JSON.stringify(parsed, null, 2), 'utf8')
  return inspectProject(dir)
}
