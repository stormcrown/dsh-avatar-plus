# dsh-avatar-plus

English | [中文](README.md)

Avatars for the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`) Web UI: one avatar beside every AI reply, one beside every message you send, per-session overrides (subagents are sessions too), and a **group-chat tab in the right sidebar** that merges the main AI and its subagents into a single timeline.

Based on [Rabbit-bot-No-002/dsh-chat-avatar](https://github.com/Rabbit-bot-No-002/dsh-chat-avatar) 0.1.0 (MIT), renamed to `dsh-avatar-plus`. The avatar rendering, settings model and upload path come from the original; everything below is what this fork adds.

![Group chat tab in the right sidebar](assets/group-chat.png)

## What this fork adds

| Capability | Original 0.1.0 | This fork |
| --- | --- | --- |
| Picking an image | uploads the raw file | **crop on import** – drag + zoom, circle or square framing, 512×512 PNG output |
| Avatar size | 16–64 px | **16–128 px**, plus a **hover card** (3 s dwell) showing a large image and the name |
| Session avatars | — | **per-`session` override** for the AI and the user image |
| Subagents | — | subagents run in their own sessions, so each one can have its own avatar and name |
| Group chat | — | **right-sidebar tab**: main AI / subagents / you, with tasks, reports and messages |
| Refresh | — | **event driven** (no polling, no timers): on chat updates it pulls subagents first, then the main AI |
| History | — | **paged**: renders the newest N entries, loads older ones as you scroll up |
| Names | — | default names for the main AI and for you, plus per-session and per-subagent overrides; font, size and color configurable |
| Colors | — | light/dark bubble palettes plus per-member overrides; names default to the member's own bubble color |
| Diagnostics | — | “Write diagnostics” button; group layout decisions land in `diag.log` |

## Installation

```bash
# local directory (development)
dsh plugin --profile <profile> add link:/path/to/dsh-avatar-plus

# packed tarball
npm run pack:tgz
dsh plugin --profile <profile> add link:/path/to/dsh-avatar-plus/dist/dsh-avatar-plus.tgz
```

Data lives in `$DSH_HOME/dsh-avatar-plus/`: `settings.json`, `avatar-ai.*`, `avatar-user.*`, `session-<id>-*.png`, `diag.log`.

Settings entry: **Settings → sidebar → Avatars**. The group chat opens from the right sidebar's **“+” / Guide** card, or from the “Open group chat” button in the settings page.

## Development

```bash
npm install
npm run build
npm run typecheck
npm test            # pure logic unit tests
npm run smoke       # host half, offline
npm run smoke:client # client bundle, offline
```

The client artifact is `window.__ModuleLoader__.load({ id: 'dsh-avatar-plus', factory })`; the id must equal the package name.

## Thanks

- Original author **[Rabbit-bot-No-002](https://github.com/Rabbit-bot-No-002)** — avatar rendering, settings model and upload logic come from [dsh-chat-avatar](https://github.com/Rabbit-bot-No-002/dsh-chat-avatar) (MIT).
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) for the plugin surfaces (`slots`, `webServer`, `dsh.client`, right-sidebar tab registry).

## License

MIT. Original copyright Rabbit-bot-No-002; the changes are MIT as well.
