<div align="center">
    <a href="https://pypi.python.org/pypi/ChatPost">
        <img src="https://img.shields.io/pypi/v/ChatPost.svg" alt="PyPI version" />
    </a>
    <a href="https://github.com/ChatArch/ChatPost/actions/workflows/ci.yml">
        <img src="https://github.com/ChatArch/ChatPost/actions/workflows/ci.yml/badge.svg" alt="Tests" />
    </a>
    <a href="https://arch.gh.wzhecnu.cn/ChatPost/">
        <img src="https://img.shields.io/badge/docs-mkdocs-blue.svg" alt="Documentation" />
    </a>
</div>

<div align="center">

[英文版](README.en.md) | [简体中文](README.md)
</div>

# ChatPost

[B 站视频投稿准备](docs/bilibili.md) 支持批量整理视频、封面和稿件信息。可选 Chrome 助手只辅助新视频表单，存稿和发布由你在站内完成。

ChatArch browser-level platform login foundation and draft entrypoint.

文档入口：<https://arch.gh.wzhecnu.cn/ChatPost/>

| 场景 | 文档 |
| --- | --- |
| 立即跑知乎/CSDN 登录与草稿路径 | [Quickstart：逻辑 Profile、知乎/CSDN 登录与草稿](docs/quickstart.md) |
| 查看当前真实命令 | [CLI 树](docs/cli-tree.md) |
| 校对当前能力和边界 | [能力地图](docs/capability-map.md) |
| Review Chrome/Profile 状态边界 | [配置、环境与状态](docs/configuration.md) |

## 快速开始

```bash
pip install ChatPost
chatpost --version
chatup playwright install 1.61.1 --browser chromium --output json -I
chatbrowser profile create zhihu-test \
  --path "$HOME/.chatarch/chatpost/profiles/test/zhihu" \
  --backend chatup-playwright \
  --label owner=chatpost \
  --label platform=zhihu \
  --label logical_profile=test \
  --output json
```

本仓库开发环境：

```bash
pip install -e ".[dev]"
chatpost --help
chatpost --version
chatpost --tree
chatpost --tree-brief
chatpost platforms --help
chatpost profiles --help
chatpost zhihu --help
chatpost zhihu profiles --help
chatpost zhihu login --help
chatpost zhihu status --help
chatpost zhihu logout --help
chatpost zhihu draft --help
chatpost xhs --help
chatpost xhs profiles --help
chatpost xhs login --help
chatpost xhs status --help
chatpost xhs logout --help
chatpost csdn --help
chatpost csdn profiles --help
chatpost csdn login --help
chatpost csdn status --help
chatpost csdn logout --help
chatpost csdn draft --help
python -m pytest -q
python -m build
```

## 当前边界

`chatpost zhihu/xhs/csdn login/status/logout PROFILE` 是纯浏览器登录基础层：它只管理受控 Chromium Profile 和页面可见登录态，不调用发布适配器、不加载发布扩展、不要求发布 token、不读取或导出 Cookie/LocalStorage/IndexedDB/session/token。知乎未登录时可输出 page-owned `login_url`；小红书与 CSDN 未登录时只支持二维码图片 handoff：`chatpost xhs login PROFILE --qrcode PATH` / `chatpost csdn login PROFILE --qrcode PATH` 写出 mode `0600` 的二维码 artifact，用户可见输出只包含 `qrcode_path`，不暴露 `login_url`、`loginconfirm`、raw data URL、base64 或二维码 token。`chatpost zhihu draft PROFILE SOURCE` 与 `chatpost csdn draft PROFILE SOURCE` 是独立 Wechatsync adapter 入口：dry-run 使用 Wechatsync CLI parser 做预览；create 通过 Wechatsync extension MCP 直连创建一个草稿，不最终公开发布。当前 Wechatsync CSDN adapter 返回 `draftOnly=true`，ChatPost 不提供 CSDN 公开 `post/publish` 命令。小红书草稿/发布尚未进入当前用户可见 CLI。

这个包依赖 `chatstyle>=0.2.0,<0.3.0`、`chatenv>=0.2.10,<0.3.0`、`chatup>=0.2.12,<0.3.0`、`chatbrowser>=0.1.5,<0.3.0`、`qrcode[pil]>=7.4,<9.0`、`websocket-client>=1.8,<2.0` 和 `websockets>=12.0,<16.0`。ChatStyle 从真实 Click 注册表生成 `chatpost --tree`（含签名）和 `chatpost --tree-brief`（不含签名）。Playwright package/browser 安装由 ChatUp 负责；浏览器 runtime/Profile/CDP metadata 边界由 ChatBrowser 承担；ChatPost runner 可用 `browser_profile = "zhihu-test"` / `browser_profile = "csdn-test"` 引用 ChatBrowser Profile，但 Wechatsync extension/bridge/receipt 仍属于 ChatPost adapter 层。
