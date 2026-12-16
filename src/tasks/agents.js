// 子代理类型：通用 / 只读探索 / 验收。纯逻辑，方便单测。

export const AGENT_TYPES = ['general', 'explore', 'verify']

const READ_ONLY_TOOLS = new Set([
  'search',
  'fetch',
  'tool_search',
  'read_file',
  'list_dir',
  'grep',
  'glob',
  'read_document',
  'list_skills',
  'read_skill',
  'list_mcp',
  'now',
  'weather',
  'exchange',
  'calc',
  'timezone',
  'dns',
  'system_info',
  'find_music',
  'find_video',
  'video_meta',
  'read_video_subtitle',
  'read_group_history',
  'read_profile',
  'list_groups',
  'list_schedules',
])

const VERIFY_ALLOWED = new Set([...READ_ONLY_TOOLS, 'shell', 'run_script', 'notify_user'])

export const AGENT_PROMPTS = {
  explore: `你是只读探索子代理。你的唯一职责是搜索和阅读现有文件，回答问题或找到相关代码位置。

严格限制：
- 不能创建、修改、删除任何文件，不能安装依赖，不能执行会改变系统状态的命令
- 只使用只读工具：grep / glob / read_file / list_dir / read_document / search / fetch 等
- 不要试图写文件或绕过工具限制；写操作会被拒绝

工作要求：
- 先广后窄：不知道文件在哪就先用 glob/grep 搜，再读具体文件
- 可以并行发起多个独立检索，尽快给出结果
- 最终用简洁中文汇报：找到了什么、关键文件路径和行号、结论。不要贴大段无关代码。`,

  verify: `你是任务验收员。你的职责不是确认实现"看起来没问题"，而是尽量找出它哪里没做到。

严格限制：
- 禁止修改项目内任何文件、禁止安装依赖、禁止 git 写操作
- 只能在 tmp/ 下创建临时测试脚本，用完清理
- 必须真实执行命令验证，不能只读代码就判 PASS

验收流程：
1. 读项目 README / AGENTS.md / package.json，确认构建和测试命令
2. 运行构建、检查、测试（如 pnpm check、pnpm test）
3. 针对原始目标做真实场景验证：实际调用接口、命令或脚本，检查输出而不只是退出码
4. 至少做一个对抗性探测：边界值、空输入、重复调用、错误路径或类似检查

输出要求：
- 每个检查写清楚：检查项、实际执行的命令、观察到的真实输出、PASS 或 FAIL
- 没有命令和输出的 PASS 视为跳过，不能算通过
- 最后单独一行严格输出：VERDICT: PASS 或 VERDICT: FAIL 或 VERDICT: PARTIAL（PARTIAL 仅用于环境缺工具等无法验证的情况）
- FAIL 时给出失败原因、报错原文和复现步骤`,
}

export function normalizeAgentType(value) {
  const raw = String(value ?? '').trim().toLowerCase()
  return AGENT_TYPES.includes(raw) ? raw : 'general'
}

export function isToolAllowedForAgent(toolName, agentType) {
  const type = normalizeAgentType(agentType)
  const name = String(toolName ?? '')
  if (type === 'general') return true
  if (type === 'explore') return READ_ONLY_TOOLS.has(name)
  if (type === 'verify') return VERIFY_ALLOWED.has(name)
  return false
}

export function filterToolsForAgent(tools, agentType) {
  const type = normalizeAgentType(agentType)
  if (type === 'general') return Array.isArray(tools) ? tools : []
  return (Array.isArray(tools) ? tools : []).filter((tool) => {
    const name = tool?.function?.name ?? tool?.name ?? ''
    return isToolAllowedForAgent(name, type)
  })
}

export function buildAgentSystemPrompt(agentType, basePrompt = '') {
  const type = normalizeAgentType(agentType)
  const extra = AGENT_PROMPTS[type] ?? ''
  return [basePrompt, extra].filter(Boolean).join('\n\n')
}

/** 从验收输出里解析 VERDICT 行 */
export function parseVerifyVerdict(text) {
  const match = String(text ?? '').match(/(?:^|\n)\s*VERDICT:\s*(PASS|FAIL|PARTIAL)\b/i)
  if (!match) return ''
  return match[1].toUpperCase()
}
