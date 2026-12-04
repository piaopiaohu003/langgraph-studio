import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createDemoServer, type DemoServerHandle } from './demoServer'
import type { BackendLogLine, BackendStatus, Settings } from '../shared/types'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class Backend extends EventEmitter {
  private status: BackendStatus = { state: 'stopped', mode: 'demo', port: 2024 }
  private child: ChildProcess | null = null
  private demo: DemoServerHandle | null = null
  private readonly containerName = `langgraph-studio-win-${process.pid}`
  private operation: Promise<BackendStatus> | null = null

  constructor(private readonly getSettings: () => Promise<Settings>) {
    super()
  }

  getStatus(): BackendStatus {
    return { ...this.status }
  }

  private setStatus(patch: Partial<BackendStatus>): void {
    this.status = { ...this.status, ...patch }
    this.emit('status', this.getStatus())
  }

  private log(stream: BackendLogLine['stream'], line: string): void {
    if (!line) return
    for (const part of line.split(/\r?\n/)) {
      if (part.trim()) this.emit('log', { stream, line: part, at: Date.now() } satisfies BackendLogLine)
    }
  }

  start(projectDir: string): Promise<BackendStatus> {
    if (!this.operation) {
      this.operation = this.startInternal(projectDir).finally(() => {
        this.operation = null
      })
    }
    return this.operation
  }

  private async startInternal(projectDir: string): Promise<BackendStatus> {
    if (this.status.state === 'running' || this.status.state === 'starting') {
      await this.stop()
    }

    const settings = await this.getSettings()
    this.setStatus({ state: 'starting', mode: settings.mode, port: settings.port, message: '正在启动后端…' })

    try {
      if (settings.mode === 'demo') {
        this.demo = await createDemoServer(settings.port)
        this.setStatus({
          state: 'running',
          mode: 'demo',
          port: this.demo.port,
          message: 'Demo 模式：内存模拟 LangGraph API'
        })
        this.log('system', `Demo API server: http://127.0.0.1:${this.demo.port}`)
        return this.getStatus()
      }

      if (settings.mode === 'docker') {
        this.spawnDocker(projectDir, settings)
      } else {
        this.spawnLocal(projectDir, settings)
      }

      const ready = await this.waitForHealth(settings.port, 120_000)
      if (!ready) {
        throw new Error('后端健康检查超时（GET /ok 未就绪）。请检查 Docker / langgraph 输出日志。')
      }

      this.setStatus({
        state: 'running',
        mode: settings.mode,
        port: settings.port,
        message: settings.mode === 'docker' ? 'Docker 化 LangGraph API Server' : '本地 LangGraph API Server'
      })
      return this.getStatus()
    } catch (err) {
      this.log('stderr', (err as Error).message)
      this.setStatus({ state: 'error', message: (err as Error).message })
      await this.stopProcess()
      throw err
    }
  }

  private spawnDocker(projectDir: string, settings: Settings): void {
    const envFile = join(projectDir, '.env')
    const args = [
      'run',
      '--rm',
      '--name',
      this.containerName,
      '-p',
      `${settings.port}:${settings.port}`,
      '-v',
      `${projectDir}:/workspace`,
      '-w',
      '/workspace'
    ]
    if (existsSync(envFile)) args.push('--env-file', envFile)
    if (settings.langsmithApiKey) args.push('-e', `LANGSMITH_API_KEY=${settings.langsmithApiKey}`)
    args.push(
      settings.dockerImage,
      'langgraph',
      'dev',
      '--host',
      '0.0.0.0',
      '--port',
      String(settings.port),
      '--no-browser'
    )

    this.log('system', `docker ${args.join(' ')}`)
    const child = spawn('docker', args, { cwd: projectDir, windowsHide: true })
    this.attachChild(child)
  }

  private spawnLocal(projectDir: string, settings: Settings): void {
    const args = ['dev', '--host', '127.0.0.1', '--port', String(settings.port), '--no-browser']
    this.log('system', `langgraph ${args.join(' ')}`)
    const child = spawn('langgraph', args, {
      cwd: projectDir,
      windowsHide: true,
      shell: process.platform === 'win32',
      env: {
        ...process.env,
        ...(settings.langsmithApiKey ? { LANGSMITH_API_KEY: settings.langsmithApiKey } : {})
      }
    })
    this.attachChild(child)
  }

  private attachChild(child: ChildProcess): void {
    this.child = child
    child.stdout?.on('data', (chunk: Buffer) => this.log('stdout', chunk.toString('utf8')))
    child.stderr?.on('data', (chunk: Buffer) => this.log('stderr', chunk.toString('utf8')))
    child.on('error', (err) => {
      this.log('stderr', `进程启动失败：${err.message}`)
      this.setStatus({ state: 'error', message: err.message })
    })
    child.on('exit', (code) => {
      this.log('system', `后端进程退出（code=${code ?? 'null'}）`)
      if (this.status.state === 'running') {
        this.setStatus({ state: 'stopped', message: `进程退出 code=${code ?? 'null'}` })
      }
    })
  }

  private async waitForHealth(port: number, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (this.child && this.child.exitCode !== null) return false
      try {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 2_000)
        const response = await fetch(`http://127.0.0.1:${port}/ok`, { signal: controller.signal })
        clearTimeout(timer)
        if (response.ok) return true
      } catch {
        // 继续轮询
      }
      await sleep(1_000)
    }
    return false
  }

  async stop(): Promise<void> {
    await this.stopProcess()
    this.setStatus({ state: 'stopped', message: undefined })
  }

  private async stopProcess(): Promise<void> {
    if (this.demo) {
      await this.demo.close().catch(() => undefined)
      this.demo = null
    }

    if (this.status.mode === 'docker') {
      const result = spawnSync('docker', ['rm', '-f', this.containerName], {
        windowsHide: true,
        timeout: 15_000
      })
      if (result.error) this.log('stderr', `docker rm 失败：${result.error.message}`)
    }

    const child = this.child
    this.child = null
    if (child && child.exitCode === null) {
      if (process.platform === 'win32' && child.pid) {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
      } else {
        child.kill('SIGTERM')
        setTimeout(() => {
          if (child.exitCode === null) child.kill('SIGKILL')
        }, 3_000).unref()
      }
    }
  }

  async restart(projectDir: string): Promise<BackendStatus> {
    await this.stop()
    await sleep(300)
    return this.start(projectDir)
  }
}
