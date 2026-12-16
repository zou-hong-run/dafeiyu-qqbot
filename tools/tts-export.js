#!/usr/bin/env node
// tts_export：把文字合成为语音文件并保留在 tmp/ttsout/ 下（speak 工具发完就删，拿不到文件）
// 用法：add_mcp name=tts_export command=node args=["tools/tts-export.js"]

import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { synthesizeSpeech } from '../src/channel/media.js'

const execFileAsync = promisify(execFile)
const outDir = path.resolve(process.cwd(), 'tmp', 'ttsout')

const TOOLS = [
  {
    name: 'tts_export',
    description: '把一段或多段中文文本合成人声配音（deepseek-tts，失败才退回 edge-tts/espeak），音频文件保留在 tmp/ttsout/ 并返回路径和时长。用于给视频加配音。',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          description: '要合成的段列表，每项 { name, text }',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: '输出文件名（不含扩展名）' },
              text: { type: 'string', description: '要念的文本' },
            },
            required: ['name', 'text'],
          },
        },
        voice: { type: 'string', description: '可选音色名（TTS_VOICES 里的名字），默认用配置里的' },
      },
      required: ['items'],
    },
  },
]

async function probeDuration(file) {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file,
    ])
    return Number.parseFloat(String(stdout).trim()) || 0
  } catch {
    return 0
  }
}

const HANDLERS = {
  async tts_export({ items, voice }) {
    if (!Array.isArray(items) || !items.length) throw new Error('items 不能为空')
    fs.mkdirSync(outDir, { recursive: true })
    const results = []
    for (const item of items) {
      const name = String(item.name || `tts-${Date.now()}`).replace(/[^\w.-]/g, '_')
      const text = String(item.text || '').trim()
      if (!text) throw new Error(`第 ${results.length + 1} 段文本为空`)
      const { file, backend } = await synthesizeSpeech(text, voice || undefined)
      const ext = path.extname(file) || '.mp3'
      const target = path.join(outDir, `${name}${ext}`)
      fs.copyFileSync(file, target)
      fs.rmSync(file, { force: true })
      const seconds = await probeDuration(target)
      results.push({ name, file: target, backend, seconds: Number(seconds.toFixed(2)), bytes: fs.statSync(target).size })
      console.error(`[tts_export] ${name} ok backend=${backend} ${seconds.toFixed(2)}s`)
    }
    return JSON.stringify(results, null, 2)
  },
}

const server = new Server({ name: 'tts-export', version: '1.0.0' }, { capabilities: { tools: {} } })
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }))
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params
  const handler = HANDLERS[name]
  if (!handler) return { content: [{ type: 'text', text: `未知工具: ${name}` }], isError: true }
  try {
    const result = await handler(args)
    return { content: [{ type: 'text', text: String(result) }] }
  } catch (error) {
    return { content: [{ type: 'text', text: `${name} 调用失败：${error?.message ?? error}` }], isError: true }
  }
})

await server.connect(new StdioServerTransport())
console.error('[tts_export] ready')
