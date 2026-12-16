import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sensitiveReason } from '../ops/file-policy.js'
import { globFiles, grepFiles, readNumberedLines } from '../ops/fs-search.js'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const MAX_CONTENT = 200_000

// 工具输出超过上限时会落盘到这里，模型需要能读回来。
// 它是 file-policy 里 tmp/ 的唯一例外：读放行；写仍然按黑名单拒（模型不需要往这儿写，
// 落盘由 chat 层自己做）。
const SPILL_PREFIX = 'tmp/tool-output/'

function resolveSafe(input, { write = false } = {}) {
  const raw = String(input ?? '').trim()
  if (!raw) throw new Error('缺少文件路径')

  const target = path.resolve(projectRoot, raw)
  if (target !== projectRoot && !target.startsWith(projectRoot + path.sep)) {
    throw new Error('路径必须在项目目录内')
  }

  const rel = path.relative(projectRoot, target).split(path.sep).join('/')
  // 密钥、记忆、日志、备份、依赖一律不开：read_file 是群聊里任何人都能调的只读工具，
  // 只挡 .env 和 data/ 的话，backups/ 里那份 memory.json 副本照样读得出来
  if (!(rel.startsWith(SPILL_PREFIX) && !write)) {
    const reason = sensitiveReason(rel)
    if (reason) throw new Error(`${rel} 不开放读写：${reason}`)
  }

  return { target, rel }
}

function truncate(text, limit) {
  const value = String(text ?? '')
  return value.length <= limit ? value : `${value.slice(0, limit)}…（共 ${value.length} 字符，已截断）`
}

async function writeFile({ path: inputPath, content }) {
  const { target, rel } = resolveSafe(inputPath, { write: true })
  const body = String(content ?? '')

  if (body.length === 0) throw new Error('内容为空')
  if (body.length > MAX_CONTENT) throw new Error(`内容 ${body.length} 字符，超过上限 ${MAX_CONTENT}`)

  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, body, 'utf8')

  return `已写入 ${rel}（${body.length} 字符）`
}

async function editFile({ path: inputPath, old_string, new_string, replace_all }) {
  const { target, rel } = resolveSafe(inputPath, { write: true })
  if (!fs.existsSync(target)) throw new Error(`文件不存在：${rel}，先用 read_file 看一眼`)

  const stat = fs.statSync(target)
  if (stat.isDirectory()) throw new Error(`${rel} 是目录，不是文件`)

  const oldText = String(old_string ?? '')
  const newText = String(new_string ?? '')
  if (!oldText) throw new Error('old_string 不能为空；要新建文件请用 write_file')
  if (oldText === newText) throw new Error('old_string 和 new_string 完全一样，没有改动')

  const original = fs.readFileSync(target, 'utf8')

  // 换行风格：纯 CRLF 的文件按 CRLF 写回，避免整文件被改动
  const crlf = !/[^\r]\n/.test(original) && original.includes('\r\n')
  const before = crlf ? original.replace(/\r\n/g, '\n') : original
  const needle = crlf ? oldText.replace(/\r\n/g, '\n') : oldText
  const replacement = crlf ? newText.replace(/\r\n/g, '\n') : newText

  const count = before.split(needle).length - 1
  if (count === 0) {
    throw new Error(
      `在 ${rel} 里没找到 old_string。可能是缩进/换行不一致，或这段内容已经被改过——` +
        '先 read_file 重新看一眼再改，别猜。',
    )
  }
  if (count > 1 && !replace_all) {
    throw new Error(
      `old_string 在 ${rel} 里出现了 ${count} 次，不唯一。` +
        '多带几行上下文把它定位到唯一位置；确实要全部替换就传 replace_all=true。',
    )
  }

  const changed = replace_all ? before.split(needle).join(replacement) : before.replace(needle, replacement)
  if (changed.length > MAX_CONTENT) throw new Error(`改完后 ${changed.length} 字符，超过上限 ${MAX_CONTENT}`)

  fs.writeFileSync(target, crlf ? changed.replace(/\n/g, '\r\n') : changed, 'utf8')

  return `已修改 ${rel}：替换 ${replace_all ? count : 1} 处，文件 ${changed.length} 字符`
}

async function readFile({ path: inputPath, limit, start_line: startLine, max_lines: maxLines }) {
  const { target, rel } = resolveSafe(inputPath)
  if (!fs.existsSync(target)) throw new Error(`文件不存在：${rel}`)

  const stat = fs.statSync(target)
  if (stat.isDirectory()) throw new Error(`${rel} 是目录，不是文件`)

  const max = Math.min(Math.max(Number(limit) || 8000, 500), 30_000)
  const numbered = readNumberedLines(fs.readFileSync(target, 'utf8'), {
    startLine,
    maxLines,
    maxChars: max,
  })
  return `=== ${rel} ===\n${numbered.text}`
}

async function grepFilesTool({ path: inputPath, pattern, glob, mode, case_sensitive: caseSensitive, literal, limit }) {
  const { target } = resolveSafe(inputPath ?? '.')
  if (!fs.existsSync(target)) throw new Error(`路径不存在：${inputPath}`)
  const rel = path.relative(projectRoot, target).split(path.sep).join('/') || '.'

  const result = grepFiles(projectRoot, {
    pattern,
    path: rel,
    glob,
    mode,
    caseSensitive,
    literal,
    limit,
  })

  if (mode === 'files_with_matches') {
    if (result.files.length === 0) return `没有找到匹配 /${pattern}/ 的文件`
    return `匹配 /${pattern}/ 的文件（${result.files.length} 个）：\n${result.files.join('\n')}`
  }
  if (mode === 'count') {
    if (result.counts.length === 0) return `没有找到匹配 /${pattern}/ 的文本`
    return `匹配计数（${result.counts.length} 个文件）：\n${result.counts.join('\n')}`
  }
  if (result.lines.length === 0) return `没有找到匹配 /${pattern}/ 的文本`
  return `匹配 /${pattern}/（显示 ${result.lines.length} 条，来自 ${result.files} 个文件）：\n${result.lines.join('\n')}`
}

async function globFilesTool({ pattern, path: inputPath, limit }) {
  const { target } = resolveSafe(inputPath ?? '.')
  if (!fs.existsSync(target)) throw new Error(`路径不存在：${inputPath}`)
  const rel = path.relative(projectRoot, target).split(path.sep).join('/') || '.'

  const matches = globFiles(projectRoot, { pattern, path: rel, limit })
  if (matches.length === 0) return `没有匹配 ${pattern} 的文件`
  return (
    `匹配 ${pattern} 的文件（${matches.length} 个，按修改时间倒序）：\n` +
    matches.map((item) => `${item.path}  (${item.size} B)`).join('\n')
  )
}

async function listDir({ path: inputPath }) {
  const { target, rel } = resolveSafe(inputPath ?? '.')
  if (!fs.existsSync(target)) throw new Error(`目录不存在：${rel}`)

  const entries = fs.readdirSync(target, { withFileTypes: true })
  if (entries.length === 0) return `${rel} 是空目录`

  const lines = entries
    .map((entry) => {
      if (entry.isDirectory()) return `${entry.name}/`
      try {
        return `${entry.name}  (${fs.statSync(path.join(target, entry.name)).size} B)`
      } catch {
        return entry.name
      }
    })
    .sort()

  return `${rel} 下共 ${lines.length} 项：\n${lines.join('\n')}`
}

export const FS_HANDLERS = {
  write_file: writeFile,
  edit_file: editFile,
  read_file: readFile,
  list_dir: listDir,
  grep: grepFilesTool,
  glob: globFilesTool,
}

export const FS_TOOLS = [
  {
    name: 'edit_file',
    description:
      '精确替换文件里的一小段内容：给出现有的 old_string 和要换成的 new_string。' +
      '改代码就该用它，不要用 write_file 整文件重写——那会把没看到的改动一起覆盖掉。' +
      'old_string 必须和文件里的内容逐字一致（缩进、换行都算），且在文件里唯一；不唯一就多带几行上下文。' +
      'read_file 返回的「行号+制表符」前缀不要带进 old_string。' +
      '改之前先 read_file 看一眼，改完再读一次确认。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对项目根的路径，如 src/sender.js' },
        old_string: { type: 'string', description: '要被替换的原文，逐字精确，不要带行号' },
        new_string: { type: 'string', description: '替换成的内容' },
        replace_all: { type: 'boolean', description: 'old_string 出现多次且全都要换时才传 true' },
      },
      required: ['path', 'old_string', 'new_string'],
    },
  },
  {
    name: 'write_file',
    description:
      '把文本内容写入项目内的文件（会覆盖原文件，目录不存在会自动创建）。' +
      '写脚本、新工具、配置用它，不要用 shell 的 heredoc——shell 命令有长度上限。' +
      '.env 和 data/ 目录不允许写入。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对项目根的路径，如 tools/my-tool.js' },
        content: { type: 'string', description: '完整文件内容' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'read_file',
    description: '读取项目内文件的内容，返回带行号的分段文本。查看日志、源码、配置时使用；长文件用 start_line / max_lines 分段读。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对项目根的路径' },
        limit: { type: 'integer', description: '最多返回多少字符，默认 8000，上限 30000' },
        start_line: { type: 'integer', description: '从第几行开始读，默认 1' },
        max_lines: { type: 'integer', description: '最多读多少行，默认 400，上限 2000' },
      },
      required: ['path'],
    },
  },
  {
    name: 'grep',
    description:
      '在项目内搜索文本，返回 路径:行号: 内容。比 shell 的 grep 更安全，也不受沙箱限制。' +
      'pattern 默认按正则匹配，literal=true 按字面量；glob 可限制文件类型（如 *.js）；' +
      'mode=files_with_matches 只列文件，mode=count 统计每个文件命中次数。',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: '搜索词或正则表达式' },
        path: { type: 'string', description: '搜索目录（相对项目根），默认项目根' },
        glob: { type: 'string', description: '文件名过滤，如 *.js 或 src/**/*.md' },
        mode: { type: 'string', enum: ['content', 'files_with_matches', 'count'], description: '输出模式，默认 content' },
        case_sensitive: { type: 'boolean', description: 'true 时区分大小写，默认不区分' },
        literal: { type: 'boolean', description: 'true 时把 pattern 当普通字符串' },
        limit: { type: 'integer', description: '最多返回多少条/文件，默认 80，上限 500' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'glob',
    description:
      '按文件名/路径模式查找项目内文件，结果按修改时间倒序。支持 **、*、?、{a,b}，如 src/**/*.js、*.md。' +
      '自动跳过 node_modules、data、logs、backups、tmp、downloads 和敏感文件。',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'glob 模式，如 src/**/*.js' },
        path: { type: 'string', description: '起始目录（相对项目根），默认项目根' },
        limit: { type: 'integer', description: '最多返回多少个文件，默认 200' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'list_dir',
    description: '列出项目内某个目录的文件和大小。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对项目根的目录，默认项目根' },
      },
    },
  },
]
