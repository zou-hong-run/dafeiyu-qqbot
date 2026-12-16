// shell 命令安全检查：独立成模块，纯函数，可单测。
// 思路不是「穷举所有危险命令」，而是先把写法归一化，再匹配；
// 同时在原始文本上检查命令替换、IFS、控制字符、重定向目标等绕过手法。

// 敏感路径：读了就要警惕
const SENSITIVE_PATH = /(\.env\b|data\/|id_rsa|\.ssh\/|authorized_keys|\/etc\/(passwd|shadow|sudoers))/i

// 外传工具：命令里同时出现敏感路径和这些，基本就是往外偷
const EXFIL_TOOL = /\b(curl|wget|nc|ncat|scp|ssh|ftp|socat)\b/i

const BLOCKED_PATTERNS = [
  { pattern: /rm\s+(-[a-zA-Z]+\s+)*\/(\s|$|\*)/, reason: '禁止删除根目录' },
  { pattern: /rm\s+(-[a-zA-Z]+\s+)*(~|\$HOME)(\/|\s|$)/, reason: '禁止删除用户主目录' },
  // 只允许删项目内的相对路径和 /tmp，别把宝塔站点、系统目录一起带走
  {
    pattern: /rm\s+(-[a-zA-Z]+\s+)*\/(?!tmp\/)[^\s]*/,
    reason: '禁止删除项目目录以外的绝对路径（只能删项目内相对路径或 /tmp 下的东西）',
  },
  { pattern: /:\(\)\s*\{.*\};\s*:/, reason: '禁止 fork 炸弹' },
  { pattern: /\b(shutdown|reboot|halt|poweroff|init\s+0)\b/i, reason: '禁止关机或重启' },
  { pattern: /\b(mkfs|fdisk|dd\s+if=|dd\s+of=\/dev)/i, reason: '禁止磁盘操作' },
  { pattern: /(cat|less|more|head|tail|grep|strings|awk|sed)[^|;]*\.env(\s|$)/i, reason: '禁止读取 .env' },
  { pattern: /\.env\b[^|;]*$/, reason: '禁止直接操作 .env' },
  { pattern: /\b(ssh-keygen|authorized_keys|id_rsa)\b/i, reason: '禁止操作 SSH 密钥' },
  { pattern: /\bchmod\s+(-R\s+)?777\s+\//i, reason: '禁止递归改根目录权限' },
  { pattern: /\bchown\s+(-R\s+)?[^\s]+\s+\//i, reason: '禁止递归改根目录属主' },
  { pattern: /^\s*(env|printenv)\s*$/i, reason: '禁止导出全部环境变量（会泄露密钥）' },
  { pattern: /\b(env|printenv)\s*\|\s*/i, reason: '禁止管道导出环境变量（会泄露密钥）' },
  { pattern: /(echo|printf|cat)[^|;]*\$\{?(DEEP_SEEK|DEEPSEEK|QQ_APP)/i, reason: '禁止打印密钥变量' },
]

// 原始文本层面的绕过手法（不依赖引号归一化）
const RAW_BLOCKED = [
  { pattern: /\$\(/, reason: '禁止命令替换 $()' },
  { pattern: new RegExp('\\x60[^\\x60]*\\x60'), reason: '禁止反引号命令替换' },
  { pattern: /<\(|>\(/, reason: '禁止进程替换 <() / >()' },
  { pattern: /(?:^|[\s;&|])=[a-zA-Z_][a-zA-Z0-9_]*/, reason: '禁止 Zsh =cmd 展开' },
  { pattern: /\$IFS|\$\{[^}]*IFS/i, reason: '禁止 IFS 变量注入（可绕过命令校验）' },
  { pattern: /\/proc\/[^\s]*\/environ/i, reason: '禁止读取 /proc/*/environ（可拿到环境变量）' },
  { pattern: /\/dev\/tcp\/|\/dev\/udp\//i, reason: '禁止通过 /dev/tcp 或 /dev/udp 建立网络连接' },
  { pattern: /\\[;&|<>]/, reason: '禁止反斜杠转义的操作符（会混淆命令边界）' },
  { pattern: /[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f]/, reason: '禁止 Unicode 空白字符（可混淆命令边界）' },
  { pattern: /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/, reason: '禁止控制字符' },
]

const SENSITIVE_REDIRECT =
  /(^|\/)(?:\.env(?:\.|$)|data\/|backups\/|logs\/|\.ssh\/|id_rsa|\.git\/)|^\/etc\/|^\/root\//i

const DESTRUCTIVE_PATTERNS = [
  { pattern: /\bgit\s+reset\s+--hard\b/, warning: '可能丢弃未提交的修改' },
  { pattern: /\bgit\s+push\b[^;&|\n]*\s(?:--force|--force-with-lease|-f)\b/, warning: '可能覆盖远端历史' },
  { pattern: /\bgit\s+clean\b(?![^;&|\n]*(?:-[a-zA-Z]*n|--dry-run))[^;&|\n]*-[a-zA-Z]*f/, warning: '可能永久删除未跟踪文件' },
  { pattern: /\bgit\s+checkout\s+(?:--\s+)?\.[ \t]*($|[;&|\n])/, warning: '可能丢弃工作区全部修改' },
  { pattern: /\bgit\s+restore\s+(?:--\s+)?\.[ \t]*($|[;&|\n])/, warning: '可能丢弃工作区全部修改' },
  { pattern: /\bgit\s+stash\s+(?:drop|clear)\b/, warning: '可能永久移除暂存内容' },
  { pattern: /\bgit\s+branch\s+(?:-D\s|--delete\s+--force|--force\s+--delete)/, warning: '可能强制删除分支' },
  { pattern: /\bgit\s+(?:commit|push|merge)\b[^;&|\n]*--no-verify\b/, warning: '可能跳过安全检查钩子' },
  { pattern: /(^|[;&|\n]\s*)rm\s+-[a-zA-Z]*[rR][a-zA-Z]*f|(^|[;&|\n]\s*)rm\s+-[a-zA-Z]*f[a-zA-Z]*[rR]/, warning: '可能递归强制删除文件' },
  { pattern: /\b(?:DROP|TRUNCATE)\s+(?:TABLE|DATABASE|SCHEMA)\b/i, warning: '可能删除数据库对象' },
  { pattern: /\bDELETE\s+FROM\s+\w+[ \t]*(?:;|"|'|\n|$)/i, warning: '可能清空数据表' },
]

/**
 * 把命令压成「匹配用的形态」：
 * - NFKC：全角 ｒｍ 变 rm
 * - 去零宽字符：防不可见字符插在中间
 * - 去引号和反斜杠：r''m / r\m 变 rm
 * - 空白归一：
 * 注意这只用于匹配，实际执行的还是原始命令。
 */
export function normalizeForMatch(raw) {
  return String(raw ?? '')
    .normalize('NFKC')
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    .replace(new RegExp(`['"\\x60]`, 'g'), '')
    .replace(/\\/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function checkSensitiveRedirects(text) {
  const regex = /(?:^|[\s;|&])(?:\d?>>?|&>>?)\s*([^\s;&|]+)/g
  let match
  while ((match = regex.exec(text)) !== null) {
    const target = String(match[1] ?? '')
      .replace(/^['"]|['"]$/g, '')
      .replace(/\\/g, '/')
    if (SENSITIVE_REDIRECT.test(target)) {
      return `禁止重定向写入敏感路径：${target}`
    }
  }
  return ''
}

/** 破坏性操作提醒（不拦截，只提示风险） */
export function destructiveWarning(raw) {
  const text = normalizeForMatch(raw)
  for (const item of DESTRUCTIVE_PATTERNS) {
    if (item.pattern.test(text)) return item.warning
  }
  return ''
}

/**
 * 检查一条命令能不能跑。
 * @returns {{ ok: boolean, reason?: string, warning?: string }}
 */
export function inspectCommand(raw, { allowTemplate = false } = {}) {
  const original = String(raw ?? '')
  if (!original.trim()) return { ok: false, reason: '命令为空' }

  // 原始文本检查：在去引号/反斜杠之前做，防止被归一化洗掉
  for (const { pattern, reason } of RAW_BLOCKED) {
    // JS/Python 脚本里的反引号是模板字符串/语法，不是 shell 命令替换
    if (allowTemplate && reason === '禁止反引号命令替换') continue
    if (pattern.test(original)) return { ok: false, reason }
  }

  const redirectReason = checkSensitiveRedirects(original)
  if (redirectReason) return { ok: false, reason: redirectReason }

  const text = normalizeForMatch(original)

  for (const { pattern, reason } of BLOCKED_PATTERNS) {
    if (pattern.test(text)) return { ok: false, reason }
  }

  // 敏感路径 + 外传工具出现在同一条命令里：可能是把密钥/数据往外发
  if (SENSITIVE_PATH.test(text) && EXFIL_TOOL.test(text)) {
    return { ok: false, reason: '命令里同时出现敏感路径和外传工具，疑似往外发送数据' }
  }

  const warning = destructiveWarning(original)
  return warning ? { ok: true, warning } : { ok: true }
}
