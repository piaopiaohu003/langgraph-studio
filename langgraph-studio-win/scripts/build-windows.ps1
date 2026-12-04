param(
  [switch]$Dev
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host '== LangGraph Studio Win ==' -ForegroundColor Cyan
node -v
npm -v

$env:ELECTRON_MIRROR = 'https://registry.npmmirror.com/-/binary/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://registry.npmmirror.com/-/binary/electron-builder-binaries/'
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'

if (-not (Test-Path 'node_modules')) {
  Write-Host '安装依赖…' -ForegroundColor Yellow
  npm install
}

if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) {
  Write-Host '下载 Electron 运行时…' -ForegroundColor Yellow
  npm rebuild electron
}

if ($Dev) {
  Write-Host '启动开发模式（electron-vite dev）…' -ForegroundColor Green
  npm run dev
  exit 0
}

Write-Host '类型检查…' -ForegroundColor Yellow
npm run typecheck

Write-Host '构建 Windows 安装包（NSIS + Portable）…' -ForegroundColor Yellow
npm run dist:win

Write-Host ''
Write-Host "完成。安装包输出目录：$root\release" -ForegroundColor Green
