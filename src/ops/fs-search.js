// 项目内只读文件检索：glob 匹配、文本 grep、带行号的分段读取。
// 不依赖 MCP/环境，方便单测。路径安全由 fs-tools 的 resolveSafe 负责。

import fs from 'node:fs'
import path from 'node:path'
import { sensitiveReason } from './file-policy.js'

const SKIP_DIRS = new Set(['.git', 'node_modules', 'data', 'logs', 'backups', 'tmp', 'downloads', '.cache'])
const TEXT_EXT = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.json', '.md', '.txt', '.yml', '.yaml', '.toml',
  '.css', '.html', '.htm', '.xml', '.sh', '.py', '.sql', '.ini', '.cfg', '.conf', '.env.example',
])
const MAX_FILE_BYTES = 512 * 1024
const MAX_VISIT = 20_000

/** 把常见 glob 语法转成正则：支持 **、*、?、{a,b}、[abc] */
export function globToRegExp(glob) {
  let source = ''
  let i = 0
  const pattern = String(glob ?? '').replace(/\\/g, '/').replace(/^\.\//, '')

  while (i < pattern.length) {
    const ch = pattern[i]
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        // **/ 可以匹配零层或多层目录
        if (pattern[i + 2] === '/') {
          source += '(?:[^/]+/)*'
          i += 3
          continue
        }
        source += '.*'
        i += 2
        continue
      }
      source += '[^/]*'
      i += 1
      continue
    }
    if (ch === '?') {
      source += '[^/]'
      i += 1
      continue
    }
    if (ch === '{') {
      const end = pattern.indexOf('}', i)
      if (end > i) {
        const parts = pattern
          .slice(i + 1, end)
          .split(',')
          .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        source += `(?:${parts.join('|')})`
        i = end + 1
        continue
      }
    }
    if (ch === '[') {
      const end = pattern.indexOf(']', i)
      if (end > i) {
        source += pattern.slice(i, end + 1)
        i = end + 1
        continue
      }
    }
    source += /[.+^$()|[\]{}\\]/.test(ch) ? `\\${ch}` : ch
    i += 1
  }
  return new RegExp(`^${source}$`)
}

export function matchGlob(relPath, glob) {
  const normalized = String(relPath ?? '').replace(/\\/g, '/').replace(/^\.\//, '')
  const regex = globToRegExp(glob)
  if (regex.test(normalized)) return true
  // 没有斜杠的 pattern 按文件名匹配，如 *.md 匹配 docs/a.md
  if (!String(glob ?? '').includes('/')) {
    const base = normalized.split('/').pop() ?? ''
    return regex.test(base)
  }
  return false
}

function walkFiles(root, startDir, visit) {
  let visited = 0
  const stack = [startDir]

  while (stack.length > 0) {
    const dir = stack.pop()
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (visited >= MAX_VISIT) return
      visited += 1
      const full = path.join(dir, entry.name)
      const rel = path.relative(root, full).split(path.sep).join('/')
      if (sensitiveReason(rel)) continue
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue
        stack.push(full)
      } else if (entry.isFile()) {
        if (visit(full, rel) === false) return
      }
    }
  }
}

export function globFiles(root, { pattern = '**/*', path: subPath = '.', limit = 200 } = {}) {
  const start = path.resolve(root, subPath || '.')
  const relStart = path.relative(root, start)
  if (relStart.startsWith('..') || path.isAbsolute(relStart)) throw new Error('路径必须在项目目录内')

  const max = Math.min(Math.max(Number(limit) || 200, 1), 1000)
  const matches = []
  walkFiles(root, start, (full, rel) => {
    if (!matchGlob(rel, pattern)) return true
    let stat
    try {
      stat = fs.statSync(full)
    } catch {
      return true
    }
    matches.push({ rel, size: stat.size, mtime: stat.mtimeMs })
    return matches.length < max * 4
  })

  return matches
    .sort((a, b) => b.mtime - a.mtime || a.rel.localeCompare(b.rel))
    .slice(0, max)
    .map((item) => ({ path: item.rel, size: item.size }))
}

function looksBinary(buffer) {
  const len = Math.min(buffer.length, 1024)
  for (let i = 0; i < len; i += 1) if (buffer[i] === 0) return true
  return false
}

function compilePattern(pattern, { caseSensitive = false, literal = false } = {}) {
  const raw = String(pattern ?? '')
  if (!raw) throw new Error('pattern 不能为空')
  const body = literal ? raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : raw
  return new RegExp(body, caseSensitive ? '' : 'i')
}

export function grepFiles(root, {
  pattern,
  path: subPath = '.',
  glob = '',
  mode = 'content',
  caseSensitive = false,
  literal = false,
  limit = 80,
} = {}) {
  const start = path.resolve(root, subPath || '.')
  const relStart = path.relative(root, start)
  if (relStart.startsWith('..') || path.isAbsolute(relStart)) throw new Error('路径必须在项目目录内')

  const regex = compilePattern(pattern, { caseSensitive, literal })
  const max = Math.min(Math.max(Number(limit) || 80, 1), 500)
  const outputMode = ['content', 'files_with_matches', 'count'].includes(mode) ? mode : 'content'
  const matches = []
  const counts = new Map()
  let fileCount = 0

  walkFiles(root, start, (full, rel) => {
    if (glob && !matchGlob(rel, glob)) return true
    const ext = path.extname(rel).toLowerCase()
    const base = path.basename(rel)
    if (ext && !TEXT_EXT.has(ext) && base !== 'Dockerfile' && base !== 'Makefile' && base !== '.gitignore') return true

    let stat
    try {
      stat = fs.statSync(full)
    } catch {
      return true
    }
    if (stat.size > MAX_FILE_BYTES) return true

    let buffer
    try {
      buffer = fs.readFileSync(full)
    } catch {
      return true
    }
    if (looksBinary(buffer)) return true
    const text = buffer.toString('utf8')
    if (!regex.test(text)) return true

    fileCount += 1
    const lines = text.split(/\r?\n/)
    let count = 0
    for (let i = 0; i < lines.length; i += 1) {
      regex.lastIndex = 0
      if (!regex.test(lines[i])) continue
      count += 1
      if (outputMode === 'content' && matches.length < max) {
        matches.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 220)}`)
      }
    }
    counts.set(rel, count)
    return outputMode === 'content' ? matches.length < max : true
  })

  if (outputMode === 'files_with_matches') {
    return { files: [...counts.keys()].slice(0, max), count: fileCount }
  }
  if (outputMode === 'count') {
    return {
      counts: [...counts.entries()].slice(0, max).map(([file, n]) => `${file}: ${n}`),
      count: fileCount,
    }
  }
  return { lines: matches, count: matches.length, files: fileCount }
}

/** 带行号的分段读取，返回可读文本和是否还有后续行 */
export function readNumberedLines(text, { startLine = 1, maxLines = 400, maxChars = 8000 } = {}) {
  const lines = String(text ?? '').split(/\r?\n/)
  const start = Math.min(Math.max(Number(startLine) || 1, 1), lines.length || 1)
  const count = Math.min(Math.max(Number(maxLines) || 400, 1), 2000)
  const budget = Math.min(Math.max(Number(maxChars) || 8000, 500), 30_000)
  const slice = lines.slice(start - 1, start - 1 + count)

  const out = []
  let used = 0
  let truncated = false
  for (let i = 0; i < slice.length; i += 1) {
    const line = `${start + i}\t${slice[i]}`
    if (used + line.length + 1 > budget && out.length > 0) {
      truncated = true
      break
    }
    out.push(line)
    used += line.length + 1
  }

  const lastShown = start + out.length - 1
  const remaining = lines.length - lastShown
  let footer = ''
  if (truncated) footer = `\n…（达到读取上限，从第 ${start} 行读到第 ${lastShown} 行，共 ${lines.length} 行；用更大的 start_line 继续）`
  else if (remaining > 0) footer = `\n…（还有 ${remaining} 行，用 start_line=${lastShown + 1} 继续读）`

  return {
    text: `== 第 ${start}-${lastShown} 行 / 共 ${lines.length} 行 ==\n${out.join('\n')}${footer}`,
    truncated,
    remaining,
  }
}
