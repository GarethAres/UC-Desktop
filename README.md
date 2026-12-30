# UC-DeskTop

UCAgent Global TUI 的独立桌面客户端。打开项目后进入 Global，输入验证需求，由现有 Global 调用 StartSuper；左侧出现真实 Super 任务，点击进入任务，再进入它的 Sub。切换页面和返回 Global 不停止任务。

## 使用

首次从源码运行时，请先按[开发与验证](#开发与验证)安装依赖并构建。构建后在仓库根目录启动：

```bash
./start.sh
```

或解压 `release/UC-DeskTop-linux-x64.tar.gz`，运行其中的 `UC-DeskTop`。便携包内含 Electron，无需安装 Node.js；后端使用你已有的 UCAgent Python 环境。

第一次打开设置项目：

- **项目目录**：与 Global TUI 相同的项目根目录，里面包含待验证的 DUT 目录。
- **Python 可执行文件**：安装了 UCAgent 依赖的 Python。本机可用同级 `UCAgent/.venv/bin/python`，程序会尝试自动填写。
- **UCAgent 源码根目录**：本次配套修改的 UCAgent 仓库。已安装同版本包时可留空。
- **配置文件**：可选，使用 UCAgent 原有配置加载规则；模型后端留空时也使用原配置。
- **工具目录**：OpenCode、EDA 等命令所在目录，多个目录用冒号分隔。程序会填写存在的 `~/.opencode/bin` 和 `~/.local/bin`。子进程 PATH 包含选定 Python 的目录、此字段和继承的 PATH。

点「打开 Global」，输入例如：

> 请验证项目中 Adder 目录的 Adder，使用 toffee-ut:ut 工作流。

DUT 名称、目录及工作流必须实际存在，并符合项目 Global 策略。桌面复用 Global 的任务发现和启动规则，不另建验证调度器。首次配置保存成功后，下次启动会自动打开这个项目。

## 页面与操作

- **Global**：提交自然语言需求，查看 Global 回复、任务状态及完成通知。停止当前 Global 回合不会取消已启动的 Super。
- **Super**：查看自己的消息、Mission、阶段、Sub 列表、运行统计和工作区文件；补充指导会进入现有规划边界。暂停、继续和结束执行使用现有任务控制。
- **Sub**：查看该 Sub 当前尝试的消息与状态。输入是给父 Super 的指导；执行控制在父 Super 上操作。
- **待处理任务**：按实际问题显示补充回复、环境恢复、预算增量或人工审核。审核带阶段版本校验，过期操作会被拒绝。
- **Console**：Super 输入框可切换为 Console 命令模式；命令目录在当前桌面连接内保持，后端要求确认的命令会显示确认框。
- **文件**：只读浏览和文本预览，界面读取上限 2 MiB。

切换时缓存最近六个任务页面的草稿、输出与滚动位置。关闭窗口或关闭项目会请求 Global 安全收尾；仅切换页面不会关闭它。真正退出后，下次启动恢复的是后端保留的项目状态，未提交草稿不落盘。

## 历史和当前边界

Global 恢复有限的队列及回复记录；界面会提示历史范围限制。在线消息按 Agent、执行和 Sub 尝试隔离。已结束任务展示保存的快照和文本日志尾部；文本日志不等同于完整结构化聊天回放。没有保存的日志会明确显示不可用。

当前一个窗口打开一个项目，支持本机 Linux x64。没有单任务入口、已有 Web/Master 地址连接入口、远程部署、文件编辑器或内嵌波形工具。便携包不包含 Python、UCAgent、模型或 EDA 工具；必须搭配含 Global 桌面接口的本次 UCAgent 版本。

模型密钥继续由 UCAgent 配置管理。桌面只保存项目路径、工具目录和后端名称等设置；私有本机 API 随机密码不进入偏好文件或进程命令行。窗口启用 Electron 沙箱和上下文隔离。

## 开发与验证

使用 Node.js 24 和 pnpm 11；依赖由锁文件固定。

```bash
pnpm install --frozen-lockfile
pnpm setup:electron
pnpm build
pnpm start
```

修改后使用 `pnpm dev` 重建并启动。

```bash
pnpm test
pnpm test:integration
pnpm test:desktop
pnpm package
UC_DESKTOP_PACKAGED=release/UC-DeskTop-linux-x64 pnpm test:desktop
```

集成与窗口测试默认使用同级 UCAgent；可设置 `UCAGENT_SOURCE` 和 `UCAGENT_PYTHON`。它们创建临时项目，启动真实 Global/Master/Super/Sub，只将模型决策替换为确定性测试后端；会写实际文件、执行 Checker 和审核门禁，不调用付费模型，不跑 DUT 仿真。窗口测试会打开和关闭测试窗口，请让它自行完成。

`pnpm exec tsx scripts/live-validation.ts` 是单独的真实模型测试，使用本机已配置的 OpenCode，可能产生模型费用。执行前确保 `opencode` 在终端 PATH 中。该测试仍是小型文件工作流，不代表 DUT 仿真验证。

参见 [架构](docs/architecture.md) 和 [验证记录](docs/validation.md)。
