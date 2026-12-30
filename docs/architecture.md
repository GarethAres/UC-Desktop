# Global 桌面架构

Electron 主进程用项目目录作 cwd，启动 `ucagent global --root <项目>/workspace --ui none --cmd-api --cmd-listen 127.0.0.1:<port> --no-web-terminal --log`。私有 stdin 携带启动参数和随机密码，入口脚本把密码交给 UCAgent 的 CMD 认证配置。主进程保留连接凭据，preload 只提供指定的 IPC 方法。

## 数据与控制

- `GET /api/session` 返回控制器状态。桌面检查协议 1、能力清单、Global 角色、管理根路径与就绪状态。后续请求携带 Global 的 `expected_client_id`。
- `/api/session/tasks` 首次获取一页，之后向 `/api/session/changes` 提交 watermark 和本页可见任务 ID。后端要求重载时保留当前分页位置。`counts` 返回作用域统计，`children` 返回展开的任务子节点。
- `/api/session/actor` 返回任务详情。页面缓存按 task_id、client_id、sub_id、sub_attempt 隔离，最多保留六个页面。Sub 快照用 attempt 选择，事件、文件、日志用 sub_attempt 选择。
- Global 的 `/api/events?view=message` 与任务的 `/api/session/events` 使用独立游标。任务的 message 和 console 分开读取，每个视图最多保留 1200 条或约 600000 字符。历史执行可读取已保存的事件和 `/api/session/logs` 文本尾部。
- `/api/session/messages` 提供保留窗口内的分页。每次提交带 submission_id，同一内容重试返回已有凭据。已归档回合只留投递凭据和去重摘要。
- `POST /api/session/action` 将用户输入、指导、Console、审核和执行控制交给原有控制器。任务动作携带观察到的 client_id，恢复请求携带 issue_id 和 expected_revision。workflow_actions 来自 Global 编排策略，未受其编排的可见任务只读。
- `/api/session/files`、`file`、`operation` 经 Master 代理访问在线执行。文本预览最多 2 MiB。活动 Sub 目录由调度器解析，桌面无需任务服务凭据。

## 工作台

- Global 的 `workbench` 能力提供 `catalog`、`issues` 和 `action=start_workflow`。目录复用 Global 的 DUT、工作流及启动配置。启动请求带稳定提交 ID，重放已确认的同内容请求返回原回执，发生冲突或前次结果未知时拒绝再次执行。
- `issues` 扫描活动任务页，按当前 Global 可见范围过滤，在 Master 批量核实等待状态和恢复动作。动作弹窗再读取在线执行，提交时校验问题标识和版本。
- `stage` 返回指定阶段的产物及变更。首阶段初始化时已经有提交，未完成的活动阶段仍从工作区读取实时变化。读取不会同步历史或产生提交。
- `history` 分页列出执行，指定 client_id 后列出该执行的 Sub 尝试。历史和当前页分开缓存。验收产物由 `artifact` 按执行身份、清单及内容摘要校验。ToffeeUT 统计只在渲染层解析该执行的已验收机器摘要。
- 浏览器与 Electron 共用渲染层和 GlobalClient。浏览器入口绑定回环地址，服务端固定启动参数，只提供构建资产和经过访问码、来源及请求大小校验的桥接方法。访问码不进入 URL、命令行或偏好文件。

## 生命周期

界面导航只切换读取目标。关闭项目向桌面启动的 Global 发送 SIGTERM，由 RuntimeHost 安全收尾。Master 独立管理任务。超时保留进程所有权，允许用户稍后重试。重开项目会启动新的 Global 并重新发现已托管的任务。
