# UC-DeskTop

UCAgent 的独立桌面客户端。打开项目后，在 Global 中描述验证需求。Global 通过 StartWorkflowTask 提交 Single 或 Multi 工作流。左栏可以查看任务，进入 Super 后可以选择具体的 Sub。切换页面不会停止任务。

## 使用

首次从源码运行时，请先按[开发与验证](#开发与验证)安装依赖并构建。构建后在仓库根目录启动：

```bash
./start.sh
```

或解压 `release/UC-DeskTop-linux-x64.tar.gz`，运行其中的 `UC-DeskTop`。便携包内含 Electron，无需安装 Node.js；后端使用你已有的 UCAgent Python 环境。

第一次打开设置项目：

- **项目目录**：与 Global TUI 相同的项目根目录，里面包含待验证的 DUT 目录。
- **Python 可执行文件**：安装了 UCAgent 依赖的 Python。本机可用本仓库内的 `UCAgent/.venv/bin/python`，程序会尝试自动填写。
- **UCAgent 源码根目录**：使用内嵌的 `UCAgent` 仓库及其 `desktop` 分支。仅在 Python 环境已安装含配套 Session 接口的版本时留空。已保存过设置的用户请核对这两项路径。
- **配置文件**：可选，使用 UCAgent 原有配置加载规则；模型后端留空时也使用原配置。
- **工具目录**：OpenCode、EDA 等命令所在目录，多个目录用冒号分隔。程序会填写存在的 `~/.opencode/bin` 和 `~/.local/bin`。子进程 PATH 包含选定 Python 的目录、此字段和继承的 PATH。

桌面以项目目录为启动目录，使用其下的 `workspace/` 作为管理根，Global 自身数据位于 `workspace/global/`。点「打开 Global」，输入例如：

> 请验证项目中 Adder 目录的 Adder，使用 toffee-ut:ut 工作流。

DUT 名称、目录及工作流必须实际存在，并符合项目 Global 策略。桌面复用 Global 的任务发现和启动规则，不另建验证调度器。首次配置保存成功后，下次启动会自动打开这个项目。

## 通过浏览器或 Paseo 体验

在仓库根目录执行以下命令。需要完成源码构建并准备好内层 Python 环境，浏览器入口使用本机 Node.js 和项目安装的 tsx。

```bash
./start-web.sh --demo
```

打开终端显示的 `http://127.0.0.1:4174/`，用 `cat` 读取终端提示的临时访问码文件，粘贴到连接页。端口可通过 `UC_DESKTOP_PORT` 指定。远程使用时将该端口通过私有隧道转发到本机同一端口，浏览器地址保留 `127.0.0.1`。服务校验 Host 和 Origin，不支持改写域名的公共预览地址。访问码可控制真实进程和工作流，请只在受信任的本机和私有通道使用。

体验项目使用脚本模型。点击「新建任务」选 Alpha，或向 Global 发送 `Verify Alpha`。等待「待处理」出现任务，打开人工审核，预览 `out/result.md` 后通过审核，进入验证结果和执行历史。体验项目有真实的 UCAgent 进程、文件和验收步骤，未运行 DUT 仿真。Ctrl+C 关闭服务、清理临时项目及其托管任务。

打开自己的项目时，使用 `./start-web.sh /项目绝对路径 [配置文件绝对路径]`。服务端固定项目、源码和 Python 路径，可用 `UCAGENT_SOURCE` 和 `UCAGENT_PYTHON` 指定后两项。此时使用项目的模型配置，可能产生费用。关闭标签页不会退出服务，Ctrl+C 会关闭本次 Global。真实项目的 Master 托管任务按正常生命周期继续运行。

## 页面与操作

- **新建任务** 可直接选择 DUT、工作流、Single 或 Multi、启动配置及补充要求。默认复用兼容任务，也可明确勾选独立创建。需要上游产物的工作流请通过 Global 提交。
- **Global**：提交自然语言需求，查看 Global 回复、任务状态及完成通知。停止当前 Global 回合不会取消已启动的 Super。
- **Single** 支持查看执行状态、发送消息和操作当前工作流。
- **Super**：查看自己的消息、Mission、阶段、Sub 列表、运行统计和工作区文件；补充指导会进入现有规划边界。暂停、继续和结束执行使用现有任务控制。
- **Sub**：查看该 Sub 当前尝试的消息与状态。输入是给父 Super 的指导；执行控制在父 Super 上操作。
- **待处理任务**：按实际问题显示补充回复、环境恢复、预算增量或人工审核。审核带阶段版本校验，过期操作会被拒绝。
- **Console**：Single 和 Super 输入框可切换为 Console 命令模式；命令目录在当前桌面连接内保持，后端要求确认的命令会显示确认框。
- **文件**：在线工作区及活动 Sub 可只读浏览和预览文本，界面读取上限 2 MiB。

- **工作流** 可展开阶段并查看产物和变更。点击在线文件预览当前内容。已删除文件仅显示状态。
- **验证结果** 展示当前执行已验收的产物。ToffeeUT 主工作流有唯一的 `docs/delivery-summary.json` 时，展示用例统计、覆盖率、失败详情及报告。任务验收和 DUT 结论分别显示。验收产物预览上限 1 MiB，截断的摘要不参与统计。
- **执行历史** 按执行和 Sub 尝试分页。历史页只读，需要操作时请从左栏打开当前任务。

切换时缓存最近六个任务页面的草稿、输出与滚动位置。关闭窗口或关闭项目会请求本窗口启动的 Global 安全收尾。Master 托管的工作流仍可继续运行。要终止任务，请在任务页明确结束执行。真正退出后，下次启动恢复的是后端保留的项目状态，未提交草稿不落盘。

## 历史和当前边界

Global 恢复队列及最近 20 个已结束回合的有限回复记录。消息按任务、执行和 Sub 尝试隔离。已结束任务展示保存的快照、事件和可用的文本日志尾部。缺少记录时会明确提示。

当前一个窗口打开一个项目，支持本机 Linux x64。支持 Global 管理的 Single 任务。没有独立的 Single 启动入口、已有 Web/Master 地址连接入口、远程部署、文件编辑器或内嵌波形工具。便携包不包含 Python、UCAgent、模型或 EDA 工具；必须搭配含 Global 桌面接口的本次 UCAgent 版本。

模型密钥继续由 UCAgent 配置管理。桌面只保存项目路径、工具目录和后端名称等设置；私有本机 API 随机密码不进入偏好文件或进程命令行。窗口启用 Electron 沙箱和上下文隔离。

## 开发与验证

使用 Node.js 24 和 pnpm 11。Python 需要 3.11 以上版本。开发时两个仓库独立维护，在内层 `UCAgent/` 的 `desktop` 分支安装配套源码。

从 UC-Desktop 根目录准备配套后端。首次使用时执行以下命令，已有独立的 `UCAgent/` 仓库时，在该仓库的 `desktop` 分支上执行 `git pull --ff-only` 即可。

```bash
git clone --branch desktop https://github.com/XS-MLVP/UCAgent.git UCAgent
```

本次工作台已使用 UCAgent 的 `454ada92` 验证。首次安装 Python 依赖时运行以下命令。

```bash
cd UCAgent
uv venv --python 3.12
uv pip install -e . pytest
cd ..
```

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
pnpm test:browser
pnpm package
UC_DESKTOP_PACKAGED=release/UC-DeskTop-linux-x64 pnpm test:desktop
```

集成与窗口测试默认使用内嵌的 UCAgent；可设置 `UCAGENT_SOURCE` 和 `UCAGENT_PYTHON`。它们创建临时项目，启动真实 Global/Master/Single/Super/Sub，只将模型决策替换为确定性测试后端；会写实际文件、执行 Checker 和审核门禁，不调用付费模型，不跑 DUT 仿真。窗口测试会打开和关闭测试窗口，请让它自行完成。

`pnpm exec tsx scripts/live-validation.ts` 是单独的真实模型测试，使用本机已配置的 OpenCode，可能产生模型费用。执行前确保 `opencode` 在终端 PATH 中。该测试仍是小型文件工作流，不代表 DUT 仿真验证。

参见 [架构](docs/architecture.md) 和 [验证记录](docs/validation.md)。
