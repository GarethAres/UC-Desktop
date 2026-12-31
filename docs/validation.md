# Session 接口验证

使用 Node.js 24、pnpm 11、Linux x64 和内层 UCAgent 的 Python 3.12 虚拟环境。

## 自动化检查

- `pnpm test` 覆盖启动环境优先级、便携包移动、连续构建换版及回滚、会话身份、认证、请求字段、任务增量更新、事件隔离、路径限制、非密偏好、提交断流与并发、最小能力和通用结果格式。
- `pnpm test:resilience` 在真实窗口中模拟统计服务中断和创建响应丢失，检查界面恢复及相同内容的重试编号。
- `pnpm build` 对 `src/`、`tests/` 和 `scripts/` 的 TypeScript 文件运行类型检查并生成 Electron 应用。
- `pnpm test:integration` 使用临时项目验证 Global、Master、Single、Super 和 Sub，检查用户消息重试、文件、操作结果、人工审核、拒绝过期审核、完成通知、日志和重开项目。
- `pnpm test:desktop` 通过 Playwright 运行 Electron，检查窗口重载、操作恢复、搜索、任务切换、草稿、文件、指导、人工审核、重新连接和上下文隔离。需要 X11 显示服务，也可使用 xvfb-run。Playwright 默认关闭 Chromium 进程沙箱，因此窗口测试不能确认主机允许正常启动 Electron。请在目标桌面环境另行运行 `uc-desktop`，确认能看到「打开工作台」。
- `pnpm test:attach` 通过真实窗口接入独立启动的 Global，检查密码错误、最近记录、重连、退出及后端身份。加 `--ssh` 可用本机 OpenSSH 客户端和 `/usr/sbin/sshd` 构建临时回环隧道，只允许转发到测试 Global。测试主动停止自己的 SSH 子进程，验证隧道恢复、连接身份和退出清理。
- `pnpm test:browser` 在无 preload 的 Chromium 中测试访问码和来源限制、新建任务、阶段产物、Console、待办审核、只读验收快照、执行与 Sub 历史和窄屏导航。
- 在 UCAgent 下运行 `.venv/bin/python -m pytest -q ucagent/applications/ToffeeUT/tests/verification_report` 检查应用摘要的失败记录、覆盖率缺失和零值、无效数据。统计测试使用合成数据，不作为 DUT 验证结论。
- `pnpm test:install` 在临时环境中测试基础安装、`UCAgent[desktop]`、`uc-desktop`、跨环境调用和原生包。使用脚本模型在 Global 进程中记录实际解释器、模块位置与版本，同时检查已有项目的自定义路径保持不变。测试切换到另一个 Python 时保留旧环境的 `PYTHONPATH`，确认实际导入路径随所选环境变化。还会验证配套版本不匹配时启动失败，并通过安装后的 `ucagent desktop --connect` 连接独立 Global，确认调用目录未创建本地项目。需先运行 `pnpm package` 并提供图形会话。
- `pnpm package` 生成三个 wheel 和自带后端的 Linux 便携包。用 `UC_DESKTOP_PACKAGED=release/UC-DeskTop-linux-x64 pnpm test:desktop` 检查打包后的程序。`pnpm package:deb` 同时生成 Ubuntu amd64 包。可使用 `dpkg-deb -x` 解包后将 `UC_DESKTOP_PACKAGED` 指向其中的 `opt/uc-desktop`，用 `apparmor_parser -Q -T` 离线检查规则。此过程不验证安装脚本与内核策略，正式启动仍需在安装后的图形会话中验证。
- 在内层 UCAgent 目录运行 `.venv/bin/python -m pytest -q tests/test_session_resources.py tests/test_agent_session_transport.py tests/test_runtime_views.py tests/test_global_*.py` 检查会话、恢复、历史和控制契约。

测试后端仅替换模型决策。工作流使用小型文件检查，实际执行调度、工具调用、人工审核和证据验收。测试在独立临时项目中运行，退出时检查项目标记并释放测试任务和自动 Master。

## 自动构建

`.github/workflows/check.yml` 在 GitHub 的 Ubuntu 24.04 临时运行器上检出独立的 UCAgent `desktop` 分支，执行类型检查、单元测试、打包、窗口和集成测试。系统包安装与卸载检查只在该临时环境中运行。工作流不发布安装包，也不上传 PyPI。

## 范围

真实模型、完整 DUT 仿真和 EDA 工具链需要另行验证。历史对话、事件和日志都受后端保留窗口限制。
