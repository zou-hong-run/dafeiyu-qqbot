// 分类记忆文件库：每条记忆一个 Markdown 文件 + MEMORY.md 索引。
// 四类：user（用户身份/偏好）、feedback（纠正与确认）、project（项目上下文）、reference（外部入口）。
// 纯文件逻辑，测试通过 useLibraryDir 指向临时目录。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
let libraryRoot = path.join(projectRoot, 'data', 'memory-library')

export const MEMORY_TYPES = ['user', 'feedback', 'project', 'reference']
const MAX_INDEX_LINES = 200
const MAX_INDEX_BYTES = 25_000
const MAX_HEADERS = 200
const MAX_CONTENT_CHARS = 1500

export function useLibraryDir(dir) {
  libraryRoot = dir
}

export function normalizeMemoryType(value) {
  const raw = String(value ?? '').trim().toLowerCase()
  return MEMORY_TYPES.includes(raw) ? raw : 'user'
}

function safeSessionDir(sessionKey, root = libraryRoot) {
  const safe = String(sessionKey ?? 'default')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120) || 'default'
  return path.join(root, safe)
}

function oneLine(value, limit = 160) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit)
}

export function slugifyTitle(title) {
  const raw = String(title ?? '').trim()
  if (!raw) return ''
  const slug = raw
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return slug || ''
}

export function parseMemoryFile(text) {
  const raw = String(text ?? '')
  const matched = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!matched) return { meta: {}, content: raw.trim() }
  const meta = {}
  for (const line of matched[1].split(/\r?\n/)) {
    const hit = line.match(/^([a-zA-Z_-]+)\s*:\s*(.*)$/)
    if (hit) meta[hit[1].toLowerCase()] = hit[2].trim()
  }
  return { meta, content: raw.slice(matched[0].length).trim() }
}

function formatMemoryFile({ title, description, type, updated, content }) {
  return [
    '---',
    `name: ${oneLine(title, 80)}`,
    `description: ${oneLine(description, 180)}`,
    `type: ${normalizeMemoryType(type)}`,
    `updated: ${updated}`,
    '---',
    '',
    String(content ?? '').trim(),
    '',
  ].join('\n')
}

export function scanMemoryLibrary(sessionKey, root = libraryRoot) {
  const dir = safeSessionDir(sessionKey, root)
  if (!fs.existsSync(dir)) return []

  const headers = []
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md') || entry.name === 'MEMORY.md') continue
    const full = path.join(dir, entry.name)
    try {
      const stat = fs.statSync(full)
      const raw = fs.readFileSync(full, 'utf8')
      const { meta, content } = parseMemoryFile(raw)
      const title = meta.name || entry.name.replace(/\.md$/, '')
      headers.push({
        file: entry.name,
        filePath: full,
        title,
        description: meta.description || oneLine(content.split('\n')[0] ?? '', 120),
        type: normalizeMemoryType(meta.type),
        updated: meta.updated || new Date(stat.mtimeMs).toISOString(),
        mtimeMs: stat.mtimeMs,
      })
    } catch {
      // 单文件坏了不影响其他记忆
    }
  }

  return headers.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, MAX_HEADERS)
}

export function buildMemoryIndex(headers) {
  const lines = ['# MEMORY', '']
  let bytes = lines.join('\n').length

  for (const item of headers ?? []) {
    if (lines.length >= MAX_INDEX_LINES + 2) break
    const line = `- [${oneLine(item.title, 80)}](${item.file}) — ${oneLine(item.description, 150)}`
    const cost = line.length + 1
    if (bytes + cost > MAX_INDEX_BYTES) break
    lines.push(line)
    bytes += cost
  }

  return lines.join('\n')
}

function rebuildIndex(dir, headers) {
  const text = buildMemoryIndex(headers)
  fs.writeFileSync(path.join(dir, 'MEMORY.md'), `${text}\n`, 'utf8')
  return text
}

export function writeMemory(sessionKey, { type, title, content, description = '' } = {}) {
  const text = String(content ?? '').trim()
  if (!text) throw new Error('记忆内容不能为空')
  const kind = normalizeMemoryType(type)
  // 标题缺省取内容第一句
  const name = oneLine(title || text.split(/[。\n]/)[0] || '未命名记忆', 80)
  const desc = oneLine(description || text, 160)

  const dir = safeSessionDir(sessionKey)
  fs.mkdirSync(dir, { recursive: true })

  const existing = scanMemoryLibrary(sessionKey).find(
    (item) => item.type === kind && item.title.toLowerCase() === name.toLowerCase(),
  )
  let file = existing?.file
  if (!file) {
    const base = slugifyTitle(name) || `memory-${Date.now().toString(36)}`
    file = `${base}.md`
    let suffix = 2
    while (fs.existsSync(path.join(dir, file))) file = `${base}-${suffix++}.md`
  }

  const updated = new Date().toISOString()
  fs.writeFileSync(
    path.join(dir, file),
    formatMemoryFile({ title: name, description: desc, type: kind, updated, content: text }),
    'utf8',
  )

  const headers = scanMemoryLibrary(sessionKey)
  rebuildIndex(dir, headers)
  return { file, title: name, type: kind, description: desc, updated, content: text }
}

function tokens(text) {
  const raw = String(text ?? '').toLowerCase()
  const words = raw.match(/[a-z0-9_]{2,}|[\u4e00-\u9fff]{2}/g) ?? []
  const grams = []
  for (const chunk of raw.match(/[\u4e00-\u9fff]+/g) ?? []) {
    for (let i = 0; i < chunk.length - 1; i += 1) grams.push(chunk.slice(i, i + 2))
  }
  return new Set([...words, ...grams])
}

export function selectRelevantMemories(headers, query, limit = 5) {
  const list = Array.isArray(headers) ? headers : []
  const max = Math.min(Math.max(Number(limit) || 5, 1), 20)
  const queryTokens = tokens(query)

  if (queryTokens.size === 0) return list.slice(0, max)

  const scored = list.map((item) => {
    const haystack = tokens(`${item.title} ${item.description} ${item.type}`)
    let overlap = 0
    for (const token of queryTokens) if (haystack.has(token)) overlap += 1
    const recency = item.mtimeMs ? Math.max(0, 1 - (Date.now() - item.mtimeMs) / (30 * 86400_000)) : 0
    return { item, score: overlap * 10 + recency }
  })

  return scored
    .filter((entry) => entry.score > 1)
    .sort((a, b) => b.score - a.score || (b.item.mtimeMs ?? 0) - (a.item.mtimeMs ?? 0))
    .slice(0, max)
    .map((entry) => entry.item)
}

export function recallLibrary(sessionKey, query, limit = 5) {
  const headers = selectRelevantMemories(scanMemoryLibrary(sessionKey), query, limit)
  return headers.map((header) => {
    let content = ''
    try {
      content = parseMemoryFile(fs.readFileSync(header.filePath, 'utf8')).content
    } catch {
      content = ''
    }
    return {
      title: header.title,
      type: header.type,
      description: header.description,
      content: content.slice(0, MAX_CONTENT_CHARS),
    }
  })
}

export function listLibrary(sessionKey) {
  return scanMemoryLibrary(sessionKey).map(({ file, title, description, type, updated }) => ({
    file,
    title,
    description,
    type,
    updated,
  }))
}

/** 按关键词删除分类记忆：标题、描述或正文命中都删，并重建索引 */
export function forgetLibrary(sessionKey, keyword) {
  const word = String(keyword ?? '').trim()
  if (!word) return []
  const dir = safeSessionDir(sessionKey)
  const headers = scanMemoryLibrary(sessionKey)
  const removed = []

  for (const header of headers) {
    let content = ''
    try {
      content = parseMemoryFile(fs.readFileSync(header.filePath, 'utf8')).content
    } catch {
      content = ''
    }
    if (!`${header.title} ${header.description} ${content}`.includes(word)) continue
    try {
      fs.rmSync(header.filePath, { force: true })
      removed.push(header.title)
    } catch {
      // 删除失败就保留
    }
  }

  if (removed.length > 0) rebuildIndex(dir, scanMemoryLibrary(sessionKey))
  return removed
}

export function clearLibrary(sessionKey) {
  const dir = safeSessionDir(sessionKey)
  try {
    fs.rmSync(dir, { recursive: true, force: true })
    return true
  } catch {
    return false
  }
}

function readConsolidateState(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'consolidate-state.json'), 'utf8')) || {}
  } catch {
    return {}
  }
}

function writeConsolidateState(root, state) {
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'consolidate-state.json'), JSON.stringify(state, null, 2), 'utf8')
}

function consolidateSessionDir(dir) {
  const sessionKey = path.basename(dir)
  const headers = scanMemoryLibrary(sessionKey, path.dirname(dir))
  const seen = new Set()
  const deduped = []
  for (const item of headers) {
    const key = `${item.type}:${item.title.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    deduped.push(item)
  }
  rebuildIndex(dir, deduped)
  return { files: headers.length, indexed: deduped.length, removedDuplicates: headers.length - deduped.length }
}

/**
 * 定期整理：满足时间门槛和新增会话数门槛才执行，加锁防并发。
 * 只做确定性整理：重建索引、去重索引项、清理过期引用，不调用模型。
 */
export function consolidateLibrary({
  minHours = 24,
  minSessions = 5,
  now = Date.now(),
  root = libraryRoot,
} = {}) {
  const state = readConsolidateState(root)
  const last = Number(state.lastConsolidatedAt) || 0
  const elapsedHours = last ? (now - last) / 3600_000 : Number.POSITIVE_INFINITY

  let dirs = []
  try {
    dirs = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(root, entry.name))
  } catch {
    return { ran: false, reason: '还没有记忆目录' }
  }

  const touched = dirs.filter((dir) => {
    try {
      return fs.statSync(dir).mtimeMs > last
    } catch {
      return false
    }
  }).length

  if (elapsedHours < minHours) return { ran: false, reason: `距离上次整理不到 ${minHours} 小时` }
  if (touched < minSessions) return { ran: false, reason: `新增会话只有 ${touched} 个，少于 ${minSessions}` }

  const lockFile = path.join(root, '.consolidate.lock')
  let lockFd
  try {
    fs.mkdirSync(root, { recursive: true })
    lockFd = fs.openSync(lockFile, 'wx')
  } catch {
    return { ran: false, reason: '另一个整理进程正在运行' }
  }

  try {
    let files = 0
    let indexed = 0
    let removedDuplicates = 0
    for (const dir of dirs) {
      const result = consolidateSessionDir(dir)
      files += result.files
      indexed += result.indexed
      removedDuplicates += result.removedDuplicates
    }
    writeConsolidateState(root, { lastConsolidatedAt: now })
    return { ran: true, sessions: dirs.length, files, indexed, removedDuplicates }
  } finally {
    try {
      fs.closeSync(lockFd)
    } catch {
      // ignore
    }
    fs.rmSync(lockFile, { force: true })
  }
}
