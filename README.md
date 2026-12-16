# dsh-avatar-plus

中文 | [English](README.en.md)

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（`dsh`）的 Web 界面加头像：**每轮 AI 回复左侧**一个、**你的每条输入右侧**一个；可以**按会话单独设头像**（子智能体是独立会话，同样适用），还附带一个在**右侧边栏**把主 AI、子智能体与你整合成时间线的**群聊 TAB**。

本项目基于 [Rabbit-bot-No-002/dsh-chat-avatar](https://github.com/Rabbit-bot-No-002/dsh-chat-avatar) 0.1.0（MIT）改造，包名改为 `dsh-avatar-plus`。原版的头像显示、设置模型与上传逻辑都保留着，下面是这一版**新增/重做**的部分。

![右侧边栏「群聊」TAB 示例](assets/group-chat.png)

## 与原版的差异

| 能力 | 原版 0.1.0 | 本版 0.10.2 |
| --- | --- | --- |
| 选图 | 直接上传原图 | **导入即裁切**：拖动 + 缩放取景，圆形/方形框，确认后输出 512×512 PNG |
| 头像尺寸 | 16–64 px | **16–128 px** |
| 悬停大图 | 无 | 头像悬停 3 秒显示大图（尺寸可配，默认 192 px） |
| 会话级头像 | 无 | **按 `session` 覆盖** AI / 用户头像，只覆盖图片、不动全局设置 |
| 子智能体 | 无 | 子智能体跑在独立会话里，**切到它的对话即可单独设头像**；也能单独起名字 |
| 群聊 | 无 | **右侧边栏 TAB**：主 AI / 子智能体 / 你并排时间线，含派活、汇报与过程发言 |
| 群聊取数 | — | 读会话日志（多帧 zstd 自解析），兼容 `subagent` 与 agent-team 的 `spawn_teammate` |
| 群聊刷新 | — | **事件驱动增量**：主对话变动时先拉子智能体、再拉主对话；无任何定时任务 |
| 群聊历史 | — | **分页**：默认只渲染最近 N 条，往上翻再补一页，不打断阅读位置 |
| 名字 | 无 | 主 AI / 用户的默认名 + 每个对话、每个子智能体的覆盖名；可配字体、字号、颜色 |
| 配色 | 无 | 气泡色板（主 AI / 我 / 10 个子智能体轮换色）+ 成员单独覆盖；名字默认跟随自己的气泡色 |
| 排版 | — | 头像靠边、名字在气泡上方、我和主 AI 在左 / 子智能体在右、气泡宽度与面板宽度可调 |
| 数值设置 | 滑块 | 所有数值项都能直接填数字 + 微调 |
| 界面语言 | 中文 | 中文 / English，跟随 DSH 的 `locale` 设置 |
| 诊断 | — | 「写入诊断」按钮 + 群聊布局判定写入 `diag.log` |

## 功能

- **AI 头像**：每轮**最终 AI 回复左侧**，贴该条消息第一行左上角。一轮只有一个。
- **用户头像**：每条输入（含运行期追问）右侧，贴第一行右上角。
- **全局可配**：显示 / 隐藏、上传图片（PNG / JPG / WebP / GIF，动态图会动，≤ 20MB）、尺寸 16–128 px、头像框形状（圆形 / 方形，默认圆形）、主 AI 与用户的默认名字。
- **导入即裁切**：选图后弹裁切框，拖动 + 缩放，圆/方取景，确认后输出 512×512 PNG。
- **会话级头像**：按 `session` 给个别对话单独设 AI / 用户头像；设置页能看到「当前会话」和「已配置的会话」列表。
- **主聊天区名字**：头像下方也显示名字，颜色与群聊页一致（0.7.4 起）。
- **群聊 TAB**：右侧边栏的「群聊」TAB，把主 AI、子智能体与你的往来按时间排成一条线；不占对话宽度。
- 设置入口：**设置 → 左侧边栏 →「头像」**。
- 不依赖任何 `@deepseek-ai/*` 运行时包（客户端只用 `slots`，宿主只用 `webServer`），没有 peer 版本耦合。

## 群聊 TAB（右侧边栏）

- 数据来自 Host 的 `GET /dsh-avatar-plus/group?session=<id>`：读会话日志（`session.v4.jsonl.zstd`），从 `subagent/catalog` 记录配出每个子智能体的会话 id，再把父会话与子会话的消息合并成一条时间线。
- **人和位置**：我和主 AI 靠左，子智能体靠右；名字与时间在气泡上方，气泡里只放正文。
- **增量**：主机端按会话缓存「已消费的字节位置 + 已解析记录」，只解新增的 zstd 帧；客户端收到主对话变动（1.2 秒防抖）后先 `scope=agents` 拉子智能体、再 `scope=main` 拉主对话。**没有轮询、没有定时器。**
- **分页**：刷新只渲染最近 `pageSize` 条（默认 60），滚到顶部再补一页，保持阅读位置；右下角有「↓ 最新」。
- **可配**：名字（默认名 + 每成员覆盖）、名字字体/字号/颜色、气泡色板与成员配色、气泡最宽、时间线窗口与单条字数上限（面板宽度由右侧边栏决定，`group.panelRatio` 仅保留兼容）。
- 入口：右侧边栏「+ / 指南」里的「群聊」卡片，或设置页的「打开群聊」按钮；没有子智能体的会话也能打开（里面就是你和主 AI 的对话）。

> 会话日志是**多帧 zstd**，而 Node 24 的 `zstdDecompressSync` 只解第一帧，所以 `src/host-zstd.ts` 自己扫帧、逐帧解压（末尾写一半的帧自动跳过），并按帧边界做增量读取。

## 安装

```bash
# 本地目录（开发用）
dsh plugin --profile <profile> add link:/path/to/dsh-avatar-plus

# 打包后安装
npm run pack:tgz
dsh plugin --profile <profile> add link:/path/to/dsh-avatar-plus/dist/dsh-avatar-plus.tgz
```

数据落在 `$DSH_HOME/dsh-avatar-plus/`：

```
settings.json                      全局设置 + sessions（会话覆盖）+ group（群聊外观/色板）+ names（名字）
avatar-ai.<ext> / avatar-user.<ext>          全局头像
session-<id>-ai.<ext> / session-<id>-user.<ext>   会话头像
diag.log                           诊断（设置页「写入诊断」按钮 / 群聊布局判定）
```

## 开发

```bash
npm install        # 会跑 prepare → tsdown 构建 lib/
npm run build      # 重新构建 Host 半 lib/index.js 与 Client 半 lib/client.js
npm run typecheck
npm test           # 纯逻辑单测（clamp / sanitize / 会话合并 / 群聊时间线 / 名字 / 配色 / dataUrl）
npm run smoke      # Host 半冒烟（含会话上传 / 回退 / 删除 / 诊断 / 群聊串行与增量）
npm run smoke:client  # Client 半冒烟（槽注册、label 形态、群聊页挂载）
```

Client 半的产物是 `window.__ModuleLoader__.load({ id: 'dsh-avatar-plus', factory })`，
`id` 必须与包名一致（`tsdown.config.ts` 的 `PLUGIN_ID`）。

## 致谢

- 原插件作者 **[Rabbit-bot-No-002](https://github.com/Rabbit-bot-No-002)**：头像显示、设置模型与上传逻辑来自他的 [dsh-chat-avatar](https://github.com/Rabbit-bot-No-002/dsh-chat-avatar)（MIT），非常感谢。
- 感谢 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 提供插件机制（`slots` / `webServer` / `dsh.client` / 会话日志格式）。

## License

MIT。原版权归 Rabbit-bot-No-002，改造部分同样以 MIT 发布。
