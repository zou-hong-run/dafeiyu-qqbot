# v3.4.0 — 工具按需加载、结构化压缩、分类记忆与安全校验升级

这一版补的是 Agent 运行时的底层能力：工具不再一次性把全部 schema 塞进上下文，上下文压缩更完整，记忆有了分类文件库，文件检索/技能/子代理/权限/钩子也都补齐。共新增 344 项单测覆盖，没有新增依赖。

---

## 一、工具与上下文

### 外部 MCP 工具延迟加载

- 外部 MCP 工具默认只列名字和简介，模型先调 `tool_search`（`select:工具名` 或关键词）取回完整 schema，再在下一轮调用
- 模型每轮都能在 `tool_search` 说明里看到当前延迟加载的工具名单，不会变成「工具消失了」
- 设 `TOOL_SEARCH=off` 可恢复全部 schema 直接暴露
- 新增 `mcp_assets`：读取 MCP 服务的 resources 和 prompts（列出资源、读资源正文、列 prompt、取 prompt 内容）

### 上下文压缩更完整

- 摘要改成九段结构化格式：先写 `<analysis>` 草稿，再写 `<summary>` 正式摘要，仓库只保存正式摘要；额度从 900 提到 1800
- 每次请求前清理较早的超长工具结果，只保留最近几条完整内容
- 大输出落盘 `tmp/tool-output/`，上下文只留 2KB 预览和文件路径，用 `read_file` 按行分段读回
- 压缩后自动重新附上最近读过的文件和技能线索

### 只读文件检索

- 新增 `grep`：支持正则/字面量、glob 过滤、路径:行号输出、仅列文件/计数模式
- 新增 `glob`：按修改时间倒序列文件，支持 `**`、`*`、`?`、`{a,b}`
- `read_file` 改为带行号输出，支持 `start_line` / `max_lines` 分段读取

---

## 二、子代理与技能

### 子代理类型

`start_task` 新增可选参数 `agent`：

| 类型 | 能力 |
|---|---|
| `general`（默认） | 通用执行 |
| `explore` | 只读探索，禁止写文件和 shell |
| `verify` | 独立验收：可跑检查和测试，要求附命令输出证据，最后输出 `VERDICT: PASS/FAIL/PARTIAL` |

### 技能扩展

- frontmatter 新增 `allowed-tools`、`arguments`、`argument-hint`、`context: fork`、`disable-model-invocation`
- `read_skill` 支持 `$ARGUMENTS` / `$0` / `$ARGUMENTS[n]` / 命名参数替换，并按 `allowed-tools` 限制当轮工具；兼容 `Read` / `Bash` 等大小写和别名
- 新增 `fork_skill`：在独立子任务里执行技能，结果返回主对话，不污染中间过程
- 技能无参数时不再清空正文占位符

---

## 三、记忆与任务

### 分类记忆文件库

- `remember` 新增可选 `type`（`user` / `feedback` / `project` / `reference`）和 `title`
- 同时写入 `data/memory-library/`：每条记忆一个 Markdown 文件 + `MEMORY.md` 索引（200 行 / 25KB 上限）
- 每轮按相关度召回最多 5 条；每 6 小时按「距上次 24 小时且新增会话 ≥5 个」门槛整理索引、去重
- `/forget` 和 `clear_memory` 会同步清理长期记忆和分类记忆库
- 定时任务迁移：写死 2026 年的旧节日节气任务，启动时自动改成按当前年份查询（新闻任务不动）
- `节日节气资料_2026.md` 增加过期警示：2027 年起必须按当年用 `search` 查询

### 任务依赖图

- `todo_write` 每项支持 `blockedBy`（前置步骤编号，从 1 开始）
- 前置步骤未完成时不能把阻塞项标成 `in_progress` / `done`，提示词显示阻塞关系

---

## 四、安全与权限

- `shell-guard` 增加原始文本检查：命令替换 `$()`、反引号、进程替换、`$IFS`、`/proc/*/environ`、`/dev/tcp`、Zsh `=cmd`、控制字符/Unicode 空白、往敏感路径重定向
- 破坏性命令（`git reset --hard`、`git push --force`、`rm -rf` 等）附风险提示；`grep` / `diff` / `find` / `test` 退出码 1 按正常结果处理
- `run_script` 的 JS/Python 模板字符串反引号单独放行，普通 shell 命令仍拦截
- 新增参数级权限规则 `data/permission-rules.txt`：`allow/deny/ask` + `工具名(内容)`，优先级 deny > ask > allow；解释器前缀等危险 allow 规则自动失效
- 新增生命周期钩子注册表 `src/ops/hooks.js`：PreToolUse / PostToolUse / PostToolUseFailure / UserPromptSubmit / Stop，可拦截、补充上下文或修改工具输入
- MCP 读取 resources/prompts 增加 5 秒超时，避免单个外部服务拖住启动

---

## 五、会感觉到的变化

| 项 | 变化 |
|---|---|
| 外部 MCP 工具 | 默认需要先 `tool_search` 加载；工具名会列在 `tool_search` 说明里，`TOOL_SEARCH=off` 可关闭 |
| `read_file` | 返回带行号文本，默认最多 400 行 / 8000 字符；长文件用 `start_line` / `max_lines` 分段 |
| `edit_file` | 提示词提醒 `old_string` 不要带行号前缀 |
| `remember` | 返回文案带分类；额外写入 `data/memory-library/`，旧 `data/memory.json` 继续兼容 |
| `todo_write` | 提示词和结果带步骤编号；不传 `blockedBy` 时行为与旧版一致 |
| `shell` | 比以前更严：命令替换、`$IFS`、敏感路径重定向等绕过写法会被拒 |
| 上下文摘要 | 新摘要为九段结构，旧会话摘要仍可读取，下次压缩时切换 |
| 工具数量 | 62 个（本地 31 + 内置 MCP 31），高危工具仍为 17 个 |

旧数据文件格式（`memory.json`、`schedules.json`、`tickets.json`、`groups/` 等）全部兼容。

---

## 升级

本次没有新增依赖，不需要重新安装：

```bash
cd /qq && git pull --rebase origin main && pm2 restart dafeiyu && pm2 save
```

启动日志里如果看到下面这行，说明旧的节日节气定时任务已经自动迁移：

```text
[定时] 已把 1 个写死 2026 年的节日节气任务改成按当前年份查询：sched-xxx
```

### 建议真机过一遍

| 项 | 怎么验 |
|---|---|
| 延迟工具加载 | 让机器人调一次 `fortune` / `song`，应先用 `tool_search` 加载再调用 |
| 文件检索 | 让它用 `grep` / `glob` / `read_file` 查一段项目代码 |
| 记忆 | `remember` 一条带 `type` 的记忆，`/memory list` 能看到，`/forget` 能删掉 |
| 技能 | 给技能加 `allowed-tools` / `$ARGUMENTS`，用 `read_skill` 或 `fork_skill` 执行 |
| 子代理 | 管理员用 `start_task` 指定 `agent=explore` 或 `verify` |
| Shell 安全 | 普通命令正常执行；`echo $(date)`、读 `.env`、写 `data/` 应被拦截 |
| 定时任务 | 重启后确认新闻和节日节气两个任务都还在，节日任务日志显示已迁移 |

---

## 测试

`pnpm check` 通过，`pnpm test` 344 项全部通过。
