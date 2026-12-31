# UC-DeskTop

UCAgent 的独立桌面客户端。打开项目后，在 Global 中描述验证需求。Global 通过 StartWorkflowTask 提交 Single 或 Multi 工作流。左栏可以查看任务，进入 Super 后可以选择具体的 Sub。切换页面不会停止任务。

## 使用

首次从源码运行时，请先按[开发与验证](#开发与验证)安装依赖并构建。构建后从仓库根目录启动工作台。

```bash
./uc-desktop
```

在 Ubuntu 24.04 amd64 上，管理员可用以下命令安装构建好的系统包。它将应用放在由 root 管理的 `/opt/uc-desktop`，添加桌面入口和 `/usr/bin/uc-desktop`。安装时为该路径的 Electron 加载 AppArmor 用户命名空间规则。其他程序的系统限制保持不变。

```bash
sudo apt install ./release/uc-desktop_0.3.0_amd64.deb
uc-desktop
```

也可以解压 `release/UC-DeskTop-linux-x64.tar.gz`，直接运行其中的 `./uc-desktop`。便携包和 Ubuntu 包都带有 Electron、独立的 Python 3.12、指定版本的 UCAgent 及 Python 依赖。可直接选择项目。

运行桌面窗口需要 Linux x64 图形会话和可用的 Chromium 沙箱。如果终端报告 `The SUID sandbox helper binary was found, but is not configured correctly`，请让管理员检查该 Electron 可执行文件的用户命名空间权限和系统沙箱配置。部分 Ubuntu 主机会通过 AppArmor 限制此权限。请勿关闭系统保护或给用户可写目录里的程序授予特权。仅通过 Paseo 体验界面时，可使用下方的浏览器预览。

### Python 安装

使用同一次构建的 `release/wheels/` 目录，任选一种方式。下面的命令适用于本地版本，无需将客户端发布到公共索引。pip 仍需要能获取 UCAgent 的第三方依赖。

**已有 UCAgent 项目，选装界面。** 常规安装 UCAgent 不引入 Electron。安装 `UCAgent[desktop]` 时仅增加客户端。以下命令用生成的文件选择配套分支版本。如需保留当前开发源码，在 UCAgent 源码根目录改用 `python -m pip install --find-links /path/to/release/wheels -e '.[desktop]'`。

```bash
python -m pip install --find-links release/wheels -r release/wheels/desktop-extra.txt
cd /path/to/project
ucagent desktop
```

`ucagent desktop` 自动使用发起命令的 Python 和 UCAgent 打开当前项目，启动 Global 并连接。可以用 `--project DIR` 指定项目。已有自定义环境路径会保留，此次启动以命令环境为准。

**直接安装 Desktop。** 建议在新的虚拟环境里运行，pip 会同时安装精确匹配的 UCAgent 和客户端。复用其他环境时，pip 可能会变更已安装的 UCAgent 版本。

```bash
python -m pip install --find-links release/wheels release/wheels/uc_desktop-0.3.0-py3-none-any.whl
uc-desktop
```

### 启动方式

```bash
uc-desktop
uc-desktop --project /path/to/project
uc-desktop --connect localhost:8765
uc-desktop --connect server-01
ucagent desktop --connect user@server-01:8765
```

直接运行 `uc-desktop` 或点击应用图标时，先打开工作台，选择项目后才启动后端。在「管理项目与服务器」中可保存、修改或移除本地项目配置。服务器在成功连接后自动保存，移除记录不会删除项目文件或停止服务。最近使用列表最多保留八项，移出最近列表的项目仍保留独立配置。点本地项目可重新启动，点已有实例可填入地址并核对原管理根，每次都需重新输入密码。

### 连接已有实例

选择「连接已有实例」，输入地址和 Global 服务密码。可连接已启用带密码 CMD API、支持 Session 协议 1 和 `messages` 能力的 Global。连接面板会列出服务端缺少的可选能力。缺少 `workbench` 时仍可与 Global 对话，表单创建和待处理入口不可用。完整功能需要配套的 Global 及 Master，升级后请确认两者都运行了新版本。Web Master 和浏览器预览端口不能用于此连接。

- 本机地址使用 `localhost:8765` 或 `127.0.0.1:8765`。
- 服务器地址使用 SSH 主机别名或 `用户名@主机`。先在终端用 `ssh server-01` 验证主机密钥并配置免交互登录。客户端使用系统 OpenSSH 和 SSH 配置，严格校验已知主机。SSH 登录端口请写入 `~/.ssh/config`。
- 地址中的端口为服务器上 Global 的 API 端口，省略时使用 8765。客户端只向服务器回环地址转发。关闭窗口或点「断开连接」会释放连接和本次隧道，服务器继续运行。

若服务器还没有运行 Global，可在服务器的项目目录里启动。将示例路径换成只有本人可读、仅含一行随机密码的文件。不要将密码写入命令行。

```bash
ucagent global --root workspace --ui none --no-web-terminal \
  --cmd-api --cmd-listen 127.0.0.1:8765 \
  --cmd-password-file "$HOME/.config/ucagent/global-password"
```

项目、DUT 目录、配置、模型及工具均由该服务器管理。客户端不需要本地项目副本。SSH 进程异常退出时，桌面会在后续访问时最多重建隧道四次，核对原 Global 身份、管理根和协议。认证或身份变更时需要手动重连。恢复连接不会重新提交命令。

### 启动本地项目

`uc-desktop --project DIR` 优先使用该项目保存的环境，首次打开使用安装时配套的环境。`ucagent desktop --project DIR` 始终用发起命令的 Python 和 UCAgent，沿用项目的模型、配置文件及工具目录，保留原有自定义路径。两种入口的 `--connect` 都只连接已有实例，不能和 `--project` 同时使用。也可以在工作台选择「本地项目」并填写以下内容。

- **项目目录**：与 Global TUI 相同的项目根目录，里面包含待验证的 DUT 目录。
- **UCAgent 运行环境** 默认使用安装时配套的版本。从源码运行则检测 `UCAgent/.venv/bin/python`。切换到「自定义本地环境」可选择另一套装有相关依赖的 Python。
- **UCAgent 源码根目录** 可选择包含 `ucagent/__init__.py` 的源码根目录。留空时使用所选 Python 中安装的版本。要切换运行环境，先关闭项目，再重新选择。
- **配置文件**：可选，使用 UCAgent 原有配置加载规则；模型后端留空时也使用原配置。
- **工具目录**：OpenCode、EDA 等命令所在目录，多个目录用冒号分隔。程序会填写存在的 `~/.opencode/bin` 和 `~/.local/bin`。子进程 PATH 包含选定 Python 的目录、此字段和继承的 PATH。

桌面以项目目录为启动目录，使用其下的 `workspace/` 作为管理根，Global 自身数据位于 `workspace/global/`。点「打开 Global」，输入例如：

> 请验证项目中 Adder 目录的 Adder，使用 toffee-ut:ut 工作流。

DUT 名称、目录及工作流必须实际存在，并符合项目 Global 策略。桌面复用 Global 的任务发现和启动规则，不另建验证调度器。成功连接后可在最近使用列表中找到此项目。

## 通过浏览器或 Paseo 体验

在仓库根目录执行以下命令。需要完成源码构建并准备好内层 Python 环境，浏览器入口使用本机 Node.js 和项目安装的 tsx。

```bash
./start-web.sh --demo
```

打开终端显示的 `http://127.0.0.1:4174/`，用 `cat` 读取终端提示的临时访问码文件，粘贴到连接页。端口可通过 `UC_DESKTOP_PORT` 指定。远程使用时将该端口通过私有隧道转发到本机同一端口，浏览器地址保留 `127.0.0.1`。服务校验 Host 和 Origin，不支持改写域名的公共预览地址。访问码可控制真实进程和工作流，请只在受信任的本机和私有通道使用。

体验项目使用脚本模型。点击「新建任务」选 Alpha，或向 Global 发送 `Verify Alpha`。等待「待处理」出现任务，打开人工审核，预览 `out/result.md` 后通过审核，进入验证结果和执行历史。体验项目有真实的 UCAgent 进程、文件和验收步骤，未运行 DUT 仿真。Ctrl+C 关闭服务、清理临时项目及其托管任务。

打开自己的项目时，使用 `./start-web.sh /项目绝对路径 [配置文件绝对路径]`。服务端固定项目、源码和 Python 路径，可用 `UCAGENT_SOURCE` 和 `UCAGENT_PYTHON` 指定后两项。此时使用项目的模型配置，可能产生费用。关闭标签页不会退出服务，Ctrl+C 会关闭本次 Global。真实项目的 Master 托管任务按正常生命周期继续运行。

## 页面与操作

- **查找任务** 侧栏支持按编号、名称、DUT 或工作流搜索，并按活动、待处理、已结束、Single 或 Super 筛选。Global 消息的关联任务可以跨页打开。右侧的 DUT 搜索限定新建任务可选的 DUT。
- **提交保护** 创建任务时若响应丢失，重新打开「新建任务」可查询上次回执。相同内容重试沿用原编号。提交不同内容前，请先查看对应任务或在核对任务列表后明确清除记录。清除本地记录不会取消任务。桌面按连接目标和项目保存待确认编号与请求摘要，浏览器预览仅在服务连接存活期间保留。

- **新建任务** 可直接选择 DUT、工作流、Single 或 Multi、启动配置及补充要求。默认复用兼容任务，也可明确勾选独立创建。需要上游产物的工作流请通过 Global 提交。
- **Global**：提交自然语言需求，查看 Global 回复、任务状态及完成通知。停止当前 Global 回合不会取消已启动的 Super。
- **Single** 支持查看执行状态、发送消息和操作当前工作流。
- **Super**：查看自己的消息、Mission、阶段、Sub 列表、运行统计和工作区文件；补充指导会进入现有规划边界。暂停、继续和结束执行使用现有任务控制。
- **Sub**：查看该 Sub 当前尝试的消息与状态。输入是给父 Super 的指导；执行控制在父 Super 上操作。
- **待处理任务**：按实际问题显示补充回复、环境恢复、预算增量或人工审核。审核带阶段版本校验，过期操作会被拒绝。
- **Console**：Single 和 Super 输入框可切换为 Console 命令模式；命令目录在当前桌面连接内保持，后端要求确认的命令会显示确认框。
- **文件**：在线工作区及活动 Sub 可只读浏览和预览文本，界面读取上限 2 MiB。

- **工作流** 可展开阶段并查看产物和变更。点击在线文件预览当前内容。已删除文件仅显示状态。
- **验证结果** 展示该次执行的已验收产物。安装了结果扩展的工作流还可显示指标、百分比及报告链接。ToffeeUT 主工作流有唯一的 `docs/delivery-summary.json` 时，展示用例统计、覆盖率、失败详情及报告。任务验收和 DUT 结论分别显示。验收产物预览上限 1 MiB，截断的摘要不参与统计。
- **执行历史** 按执行和 Sub 尝试分页。历史页只读，需要操作时请从左栏打开当前任务。

桌面窗口重载后恢复主进程持有的连接、选中的任务和该连接内的近期操作回执。操作回执受后端保留窗口限制，退出后不保存命令和输出。切换时缓存最近六个任务页面的草稿、输出与滚动位置。关闭本地项目会请求本窗口启动的 Global 安全收尾。关闭外部连接只断开客户端。Master 托管的工作流仍可继续运行。要终止任务，请在任务页明确结束执行。真正退出后，下次启动恢复的是后端保留的项目状态，未提交草稿不落盘。

## 历史和当前边界

Global 恢复队列及最近 20 个已结束回合的有限回复记录。消息按任务、执行和 Sub 尝试隔离。已结束任务展示保存的快照、事件和可用的文本日志尾部。缺少记录时会明确提示。

当前支持 Linux x64，一个窗口连接一个 Global。支持从 Global 管理 Single 和 Multi。远程连接要求服务器已经启动 Global，客户端不负责远程部署。安装包不提供模型账号或 EDA 工具。

模型密钥继续由 UCAgent 配置管理。桌面保存项目路径、工具目录、后端名称、实例地址和管理根等非密信息。服务密码不进入偏好文件或进程命令行。窗口启用 Electron 沙箱和上下文隔离。

## 开发与验证

使用 Node.js 24 和 pnpm 11。Python 需要 3.11 以上版本。开发时两个仓库独立维护，在内层 `UCAgent/` 的 `desktop` 分支安装配套源码。

从 UC-Desktop 根目录准备配套后端。首次使用时执行以下命令，已有独立的 `UCAgent/` 仓库时，在该仓库的 `desktop` 分支上执行 `git pull --ff-only` 即可。

```bash
git clone --branch desktop https://github.com/XS-MLVP/UCAgent.git UCAgent
```

`ucagent desktop` 需要包含环境绑定入口的 UCAgent 和可执行的 `uc-desktop`。开发时可将本仓库根目录加入 PATH。首次安装 Python 依赖时运行以下命令。后续拉取时如果 `pyproject.toml` 或安装入口发生变化，请在 `UCAgent/` 中重新运行 `uv pip install -e . pytest` 以刷新安装元数据。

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
pnpm test:resilience
pnpm test:integration
pnpm test:desktop
pnpm test:browser
pnpm test:attach
pnpm test:attach --ssh
uv python install 3.12
pnpm package
pnpm test:install
# Ubuntu amd64 系统包需要 dpkg-deb，构建不会安装或加载策略
pnpm package:deb
UC_DESKTOP_PACKAGED=release/UC-DeskTop-linux-x64 pnpm test:desktop
```

打包需要 uv 管理的 CPython 3.12 和配套的 UCAgent Git 工作树。`pnpm package` 在临时目录中构建 UCAgent，使用包含未提交修改的源码标识锁定完整版本。`release/wheels/` 中包含 UCAgent、`uc-desktop-client`、`uc-desktop` 三个 wheel，以及选装所需的 `desktop-extra.txt`。分发 Python 安装包时请一起提供该目录。

每次打包先在 `release/` 下的临时目录生成整套产物，成功后替换便携目录、压缩包和 `wheels/`。`pnpm package:deb` 还会替换本项目的 Ubuntu amd64 安装包。如需保留历史版本，请先移至其他目录。将自建文件放在 `wheels/` 外，遇到无关文件时构建会停止并保留原目录。

集成与窗口测试默认使用本仓库下的 `UCAgent/` 源码及其 `.venv/bin/python`，可通过 `UCAGENT_SOURCE` 和 `UCAGENT_PYTHON` 更换。`UC_DESKTOP_PACKAGED` 指定要测试的客户端目录。`test:install` 另行创建干净的安装环境，并验证原生包实际使用其自带的 Python 和 UCAgent。它们创建临时项目，启动真实 Global/Master/Single/Super/Sub，只将模型决策替换为确定性测试后端；会写实际文件、执行 Checker 和审核门禁，不调用付费模型，不跑 DUT 仿真。窗口测试会打开和关闭测试窗口，请让它自行完成。

`pnpm exec tsx scripts/live-validation.ts` 是单独的真实模型测试，使用本机已配置的 OpenCode，可能产生模型费用。执行前确保 `opencode` 在终端 PATH 中。该测试仍是小型文件工作流，不代表 DUT 仿真验证。

参见 [架构](docs/architecture.md) 和 [验证记录](docs/validation.md)。
