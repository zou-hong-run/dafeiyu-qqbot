// 上下文压缩辅助：结构化摘要、旧工具结果清理、大输出落盘提示、压缩后恢复线索。
// 纯函数为主，方便单测。

const OLD_TOOL_PLACEHOLDER = '[旧工具结果已清理]'

export const COMPACT_SUMMARY_PROMPT = `你要为当前会话写一份交接摘要：写完之后，早期对话原文会被清掉，接手的只有最近几轮原文和这份摘要。

先在一个 <analysis> 块里按时间顺序梳理要点（这部分不会进入后续上下文），然后在 <summary> 块里输出正式摘要。

正式摘要必须包含这些小节：
1. 主要请求与意图
2. 关键技术概念
3. 文件与代码位置（具体路径、关键修改）
4. 错误与修复（报错原文、用户纠正过什么）
5. 问题解决过程
6. 用户消息里不能丢的要求
7. 待办与未完成事项
8. 当前工作与下一步

要求：
- 用对话本来使用的语言写
- 自包含，没看过前文的人也能看懂在做什么、做到哪
- 保留具体事实：命令、文件路径、参数、返回值、错误原文、关键数字；别写成「已处理若干问题」
- 拿不准或没验证的明确写「未验证」
- 去掉寒暄和重复内容；总长控制在 900 字以内`

export function buildCompactPrompt(previous = '', transcript = '') {
  const prev = String(previous ?? '').trim() || '（无）'
  const body = String(transcript ?? '').trim()
  return `${COMPACT_SUMMARY_PROMPT}\n\n【已有摘要】\n${prev}\n\n【新增对话】\n${body}`
}

/** 只保留正式摘要：去掉 <analysis> 草稿，若存在 <summary> 则取其中内容 */
export function extractCompactSummary(text) {
  let value = String(text ?? '').trim()
  if (!value) return ''

  value = value.replace(/<analysis>[\s\S]*?<\/analysis>/gi, '').trim()

  const summary = value.match(/<summary>([\s\S]*?)<\/summary>/i)
  if (summary) value = summary[1].trim()

  return value
}

/**
 * 旧工具结果清理：只替换较早的、超长的工具消息内容，保留最近 keepRecent 条完整。
 * 直接修改 messages 数组里的 content，返回清理掉的条数。
 */
export function shrinkOldToolResults(messages, { keepRecent = 6, minChars = 800 } = {}) {
  if (!Array.isArray(messages)) return 0
  const toolIndexes = []
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i]?.role === 'tool') toolIndexes.push(i)
  }
  const keep = Math.max(0, Number(keepRecent) || 0)
  const protectedIndexes = new Set(keep === 0 ? [] : toolIndexes.slice(-keep))
  let changed = 0

  for (const index of toolIndexes) {
    if (protectedIndexes.has(index)) continue
    const content = String(messages[index].content ?? '')
    if (content.length <= minChars) continue
    if (content.startsWith(OLD_TOOL_PLACEHOLDER)) continue
    messages[index] = {
      ...messages[index],
      content: `${OLD_TOOL_PLACEHOLDER} 原内容 ${content.length} 字，需要细节请重新调用对应工具。`,
    }
    changed += 1
  }
  return changed
}

export const SPILL_PREVIEW_CHARS = 2000

/** 大工具结果落盘后的上下文提示：2KB 预览 + 文件路径 + 行数，方便按行读 */
export function buildSpillMessage(text, savedPath) {
  const raw = String(text ?? '')
  const slice = raw.slice(0, SPILL_PREVIEW_CHARS)
  const lastNewline = slice.lastIndexOf('\n')
  const cut = lastNewline > SPILL_PREVIEW_CHARS * 0.5 ? lastNewline : slice.length
  const preview = raw.slice(0, cut)
  const lines = raw.split('\n').length
  return (
    `${preview}\n\n` +
    `…（后文未展开。全文共 ${raw.length} 字符 / ${lines} 行，已存到 ${savedPath}；` +
    `用 read_file 传 path=${savedPath} 和 start_line/max_lines 分段读，找关键词用 grep。）`
  )
}

// 压缩后需要恢复的线索：最近读过的文件和刚读过的技能，按会话保存
const recentBySession = new Map()
const MAX_SESSIONS = 200
const MAX_FILES = 5
const MAX_SKILLS = 3
const MAX_SKILL_CHARS = 1200

function stateOf(sessionKey) {
  let state = recentBySession.get(sessionKey)
  if (!state) {
    state = { files: [], skills: [] }
    recentBySession.set(sessionKey, state)
    if (recentBySession.size > MAX_SESSIONS) {
      recentBySession.delete(recentBySession.keys().next().value)
    }
  }
  return state
}

export function trackReadFile(sessionKey, filePath) {
  const clean = String(filePath ?? '').trim()
  if (!sessionKey || !clean) return
  const state = stateOf(sessionKey)
  state.files = [clean, ...state.files.filter((item) => item !== clean)].slice(0, MAX_FILES)
}

export function trackReadSkill(sessionKey, name, content) {
  const clean = String(name ?? '').trim()
  if (!sessionKey || !clean) return
  const state = stateOf(sessionKey)
  const brief = String(content ?? '').slice(0, MAX_SKILL_CHARS)
  state.skills = [{ name: clean, content: brief }, ...state.skills.filter((item) => item.name !== clean)].slice(
    0,
    MAX_SKILLS,
  )
}

export function clearCompactState(sessionKey) {
  recentBySession.delete(sessionKey)
}

export function formatRestoreReminder(sessionKey) {
  const state = recentBySession.get(sessionKey)
  if (!state) return ''
  const parts = []
  if (state.files.length > 0) parts.push(`压缩前最近读过的文件：${state.files.join('、')}（需要细节重新 read_file）`)
  if (state.skills.length > 0) {
    const skillText = state.skills.map((item) => `### ${item.name}\n${item.content}`).join('\n\n')
    parts.push(`压缩前读过的技能：\n${skillText}`)
  }
  if (parts.length === 0) return ''
  return `<system-reminder>\n【压缩后的上下文线索】\n${parts.join('\n')}\n</system-reminder>`
}
