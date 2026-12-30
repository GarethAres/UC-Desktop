# Session 接口验证

使用 Node.js 24、pnpm 11、Linux x64 和内层 UCAgent 的 Python 3.12 虚拟环境。

## 自动化检查

- `pnpm test` 覆盖会话身份、认证、请求字段、任务增量更新、事件隔离与路径限制。
- `pnpm build` 运行 TypeScript 类型检查并生成 Electron 应用。
- `pnpm test:integration` 使用临时项目验证 Global、Master、Single、Super 和 Sub，检查用户消息重试、文件、操作结果、人工审核、拒绝过期审核、完成通知、日志和重开项目。
- `pnpm test:desktop` 通过 Playwright 运行 Electron，检查任务切换、草稿、文件、指导、人工审核、重新连接和上下文隔离。需要 X11 显示服务，也可使用 xvfb-run。
- `pnpm test:browser` 在无 preload 的 Chromium 中测试访问码和来源限制、新建任务、阶段产物、Console、待办审核、只读验收快照、执行与 Sub 历史和窄屏导航。
- `pnpm test` 同时检查 ToffeeUT 摘要的失败记录、覆盖率缺失和零值、无效数据。统计测试使用合成数据，不作为 DUT 验证结论。
- `pnpm package` 生成 Linux 便携包。用 `UC_DESKTOP_PACKAGED=release/UC-DeskTop-linux-x64 pnpm test:desktop` 检查打包后的程序。
- 在内层 UCAgent 目录运行 `.venv/bin/python -m pytest -q tests/test_session_resources.py tests/test_agent_session_transport.py tests/test_runtime_views.py tests/test_global_*.py` 检查会话、恢复、历史和控制契约。

测试后端仅替换模型决策。工作流使用小型文件检查，实际执行调度、工具调用、人工审核和证据验收。测试在独立临时项目中运行，退出时检查项目标记并释放测试任务和自动 Master。

## 范围

真实模型、完整 DUT 仿真和 EDA 工具链需要另行验证。历史对话、事件和日志都受后端保留窗口限制。
