# Global 桌面架构

Electron 主进程用项目目录作 cwd，启动 `ucagent global --root <项目>/workspace --ui none --cmd-api --cmd-listen 127.0.0.1:<port> --no-web-terminal --log`。私有 stdin 携带启动参数和随机密码，入口脚本把密码交给 UCAgent 的 CMD 认证配置。主进程保留连接凭据，preload 只提供指定的 IPC 方法。

`UCAgent[desktop]` 只增加 `uc-desktop-client`。独立安装的 `uc-desktop` 是组合包，精确依赖同一批构建的客户端和 UCAgent。构建程序复用 `make/build_local.py` 的源码快照标识，原生包另带可移动的 CPython 3.12 和私有依赖目录。

`ucagent desktop` 优先使用当前解释器的脚本目录，再查 PATH。它将解释器、实际导入根目录及版本交给主进程，无参数时自动打开当前目录。此启动方式临时覆盖项目保存的 Python 与源码路径。直接打开 `uc-desktop` 时先选项目，Python 入口使用其安装环境，原生包使用相对于可执行文件解析的 `runtime.json`。默认环境的项目记录保存选择标记，移动目录后重新解析。选择自定义环境才保存具体路径。启动脚本核对实际导入的模块和指定版本，发生不匹配时停止启动并显示原因。

`--project` 选择本地项目，`--connect` 填入已有实例的地址。浏览器预览仍由服务端绑定单个本地项目。

接入本机已有实例时，主进程直接请求指定回环端口。远程连接会启动一个受管 OpenSSH 子进程，把权限隔离的临时 Unix socket 转发到远端回环地址。密码在连接表单提交后清除，主进程用它发起 HTTP Basic 鉴权。SSH 选项与服务 URL 由主进程构造，HTTP 客户端禁止自动跳转。

## 开发与安装目录

开发时 `UC-Desktop/UCAgent/` 是独立的 Git 工作树，Desktop 的构建脚本读取它来生成配套版本。安装后无需保留这两个源码目录。

```text
Python 环境/
├── bin/                     ucagent 和 uc-desktop
└── lib/python3.x/site-packages/
    ├── ucagent/             框架
    └── uc_desktop/          客户端和 Electron

/opt/uc-desktop/             Ubuntu 安装路径，便携包可整体移动
├── uc-desktop
├── electron
├── resources/app/           窗口、主进程和后端入口
├── runtime.json             配套版本和相对路径
└── runtime/
    ├── bin/python
    └── lib/python3.12/site-packages/ucagent/
```

Python 安装中两个模块平级。组合包 `uc-desktop` 只声明精确版本依赖，命令由 `uc-desktop-client` 提供。Ubuntu 包另安装 `/usr/bin/uc-desktop` 和应用菜单入口。项目及 `workspace/` 由运行 Global 的机器管理，用户偏好保存在客户端，远程连接无需复制项目。

```text
ucagent desktop ── 当前解释器和源码 ──┐
uc-desktop 或图标 ── 选项目及环境 ────┴─ 启动本地 Global → 身份校验 → 工作台
任一入口 --connect ── 本机或 SSH ────── 连接已有 Global → 身份校验 → 工作台

关闭本地项目 → 停止本窗口启动的 Global → Master 继续管理已提交的任务
断开已有实例 → 释放连接及本次 SSH 隧道 → 外部 Global 和 Master 继续运行
```

## 数据与控制

- `GET /api/session` 返回控制器状态。桌面要求协议 1 和 `messages`，按其余能力决定可用操作，同时检查 Global 角色、管理根路径与就绪状态。本地启动校验项目的 `workspace`，初次接入已有实例采用服务返回的绝对管理根，再从最近记录连接时核对保存的管理根。后续请求携带 Global 的 `expected_client_id`。
- `/api/session/tasks` 首次获取一页，具备 `task_changes` 且没有搜索筛选时向 `/api/session/changes` 提交 watermark 和本页可见任务 ID。后端要求重载时保留当前分页位置。`task_search` 支持 `query` 和 `filter_by`，由 Master 在分页前过滤，搜索时按当前游标刷新整页。`related_tasks` 通过 `related` 按当前消息页的请求 ID 查找最多 100 条关联记录并重新校验可见性。`counts` 返回作用域统计，`children` 返回展开的任务子节点。
- `/api/session/actor` 返回任务详情。页面缓存按 task_id、client_id、sub_id、sub_attempt 隔离，最多保留六个页面。Sub 快照用 attempt 选择，事件、文件、日志用 sub_attempt 选择。
- Global 的 `/api/events?view=message` 与任务的 `/api/session/events` 使用独立游标。任务的 message 和 console 分开读取，每个视图最多保留 1200 条或约 600000 字符。历史执行可读取已保存的事件和 `/api/session/logs` 文本尾部。
- `/api/session/messages` 提供保留窗口内的分页。每次提交带 submission_id，同一内容重试返回已有凭据。已归档回合只留投递凭据和去重摘要。
- `POST /api/session/action` 将用户输入、指导、Console、审核和执行控制交给原有控制器。任务动作携带观察到的 client_id，恢复请求携带 issue_id 和 expected_revision。workflow_actions 来自 Global 编排策略，未受其编排的可见任务只读。
- `/api/session/files`、`file`、`operation` 经 Master 代理访问在线执行。文本预览最多 2 MiB。活动 Sub 目录由调度器解析，桌面无需任务服务凭据。

## 工作台

- Global 的 `workbench` 能力提供 `catalog`、`issues` 和 `action=start_workflow`。目录复用 Global 的 DUT、工作流及启动配置。启动请求带稳定提交 ID，重放已确认的同内容请求返回原回执，发生冲突或前次结果未知时拒绝再次执行。
- `issues` 扫描活动任务页，按当前 Global 可见范围过滤，在 Master 批量核实等待状态和恢复动作。动作弹窗再读取在线执行，提交时校验问题标识和版本。
- `stage` 返回指定阶段的产物及变更。首阶段初始化时已经有提交，未完成的活动阶段仍从工作区读取实时变化。读取不会同步历史或产生提交。
- `history` 分页列出执行，指定 client_id 后列出该执行的 Sub 尝试。历史和当前页分开缓存。验收产物由 `artifact` 按执行身份、清单及内容摘要校验。支持 `result_view` 时，`result` 通过工作流的 `PluginWorkflow.result_view(paths, read)` 获取摘要。ToffeeUT 自行解析机器摘要，客户端只展示通用结果。只允许读清单内经 Master 验证的完整文本，每个文件最多 1 MiB，视图最多 2 MiB。未提供摘要时仍可查看已验收产物。
- 浏览器与 Electron 共用渲染层和 GlobalClient。浏览器入口绑定回环地址，服务端固定启动参数，只提供构建资产和经过访问码、来源及请求大小校验的桥接方法。访问码不进入 URL、命令行或偏好文件。

## 连接与恢复

- Electron 主进程保留活动连接。页面重载从 `preferences` 恢复连接，使用按连接隔离的 `sessionStorage` 恢复选择。近期操作编号仅保留在连接内，每个执行或 Sub 尝试最多 10 个，最多 100 组。操作终态停止轮询。
- 连接、统计、任务、对话和关联任务独立刷新。后台降低频率，失败时退避，恢复后清除对应提示。SSH 进程退出后并发请求共享一次恢复，连续失败最多尝试四次。恢复会校验原身份，不重放已经发出的请求。
- `project-settings.json` 分开保存项目与服务器配置、最近八条记录。读取失败时保护原文件。开发模式只检测当前源码下的 `UCAgent/`。Ubuntu 系统包只为 `/opt/uc-desktop/electron` 安装用户命名空间规则。
- 表单启动前先记录一个待确认的编号和请求摘要。桌面在用户数据目录按目标与项目隔离记录，浏览器服务在内存中保留。`submission_query` 提供 `submission` 只读查询，区分未知、已提交、已受理与被阻止。请求结果不明时禁止换内容覆盖原记录，须核对任务后显式清除。

## 生命周期

界面导航只切换读取目标。关闭本地项目向桌面启动的 Global 发送 SIGTERM，由 RuntimeHost 安全收尾。Master 独立管理任务。超时保留进程所有权，允许用户稍后重试。重开本地项目会启动新的 Global 并重新发现已托管的任务。外部会话只断开连接并清理本窗口的隧道，不向 Global 或 Master 发送停止请求。
