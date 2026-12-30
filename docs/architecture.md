# Global 桌面架构

## 仓库边界

UC-DeskTop 独立维护 Electron 主进程、受限 preload 桥和 React 页面。UCAgent 维护模型调用、任务队列、Master、Super/Sub 生命周期、恢复、预算、阶段检查、审核与证据验收。

桌面启动 Python 子进程，通过私有 stdin 传递源码路径和参数。UCAgent 使用 `--agent-mode multi --headless --export-cmd-api` 运行常驻 Global；本机 API 使用随机端口与密码。桌面不加载 Web 页面，也不模拟 TUI 终端。

```text
Desktop renderer → preload → Electron main → authenticated localhost Global API
                                                  ↓
                                     Global inbox / AgentSessions
                                                  ↓
                                          Master → Super → Sub
```

只需在设置中指定 UCAgent 源码及 Python 环境，不需要合并两个 Git 仓库，也无需在桌面复制验证逻辑。接口协议版本为 1；不符合项目身份或 Global 角色的后端拒绝连接。

## 数据与控制

`GET /api/global` 返回身份、就绪状态、队列和统计；`POST /api/global/messages` 接入 TUI 同一个持久队列。每次用户提交带稳定 submission_id：网络重试使用相同身份，内容变更不能复用旧身份。运行时通知另用 event_id，不赋予用户文本通知权限。

`/api/global/tasks` 按 Global 当前作用域分页；任务详情、事件和日志复用 `ucagent.interfaces.agent_view`，TUI 也使用这一适配器。Sub 按 task/client/worker/attempt 隔离；页面切换只改变查询对象，不触发任务暂停或恢复。

任务动作携带显示时的 expected_client_id；Console 和审核还在最终执行进程再次校验，防止 Master 转发切换到另一次执行。人工审核带 expected_revision，恢复带 issue_id；原有 Runtime 门禁决定是否接受。只有 Master 的 task_outcome=succeeded 且 evidence_status=accepted 才显示任务成功。

## 生命周期与保留范围

Electron 只管理自己启动的 Global。关闭请求经过其正常关闭流程，超时保留所有权和错误提示，不强制 SIGKILL。启动清空本次 Global 的 init_cmds，并关闭自动模型循环；用户消息驱动现有 Global 队列，不修改用户配置文件。

后台持续刷新 Global 队列和任务摘要；只轮询当前 Super/Sub 详情。页面缓存最多六项，每类事件最多 1200 条且文本最多约 600000 字符。Global 界面最多保留 100 条已加载消息；后端队列和恢复范围另有自己的界限。输出缺口和历史不可用不伪装成完整记录。

文件预览复用 UCAgent 原有工作区访问检查。主进程持有网络凭据，renderer 无 Node、任意 URL 请求或文件系统能力。Markdown 不执行 HTML，不加载远程图片。
