# Galgame 剧情桥 · gal-story-bridge

把聊天对话或聊天记录编译成 **LetsGal Studio** 工程。只处理剧情结构——旁白、台词、分支、片段——图片和音频素材不碰。

DeepSeek Harness 插件 + 独立 CLI，两者共用同一套 `lib/`。

## 安装

### 从插件市场

在 DSH 的 **插件 → Discover** 里添加这个索引：

```
https://cdn.jsdelivr.net/gh/de43de/gal-story-bridge@main/market/index.json
```

然后在列表里装 **Galgame 剧情桥**。

> 索引地址的三种写法，按需要挑：
> - `@main` — 长期跟随最新，但 jsDelivr 对分支有约 12 小时缓存，新发布不会即时可见。
> - `@v0.2.1` — 版本固定，内容不可变；新 tag 在 jsDelivr 上需要一段时间才索引完成（可能有 404）。
> - `@32e7b05` — commit 直链，**立即可用**且永久有效，适合刚发布就想拿到最新版。

### 直接装

```bash
# 本地目录
dsh plugin add /path/to/gal-story-bridge
```

或在 DSH 里 **Plugins → Add plugin** 指向这个目录。安装后需要重启 DSH，Host 侧才会加载新模块。

## 给 agent 用：三个工具

| 工具 | 作用 |
|---|---|
| `gal_chat_parse` | 读聊天记录（文件 / 原文 / 当前会话），还原说话人轮次 |
| `gal_story_build` | 剧情树 → LetsGal 工程（新建 / 追加章节） |
| `gal_project_check` | 校验章节、片段、角色引用的完整性 |
| `gal_image_backends` | 探测生图后端（ComfyUI 在线状态 / 显存 / checkpoint、已配置的 API） |
| `gal_gen_image` | 生成图像素材，落进 `assets/` 并登记进清单 |

## 生图：接本地 ComfyUI 或生图 API

素材可以是别人画的，也可以是现场生成的。

```bash
# 先看后端在不在
gal_image_backends(projectDir="…/雨夜站台")

# 出一张立绘
gal_gen_image(
  projectDir="…/雨夜站台",
  prompt="1girl, long silver hair, white blouse, rainy train platform, cinematic lighting",
  kind="character",
  template="sdxl",
)
```

生成完直接写进 `assets/characters/`，登记进 `assets/.manifest.json`（键是文件 MD5），Studio 里立刻可选。

**两个模板**（都来自 `E:\绘图\_workflows` 里验证过的 API 格式工作流）：

| template | 模型 | 默认尺寸 | 步数 |
|---|---|---|---|
| `sdxl` | Illustrious-XL-v1.1 | 832×1216 | 28 |
| `zimage` | Z-Image-Turbo Q4_K_M (GGUF) | 1024×1024 | 8 |

**两个后端**：

- **ComfyUI** — 默认 `http://127.0.0.1:8188`（`comfyUrl` 或 `COMFYUI_URL` 覆盖）。启动用 `E:\绘图\启动ComfyUI.bat`。
- **生图 API** — 任意 OpenAI 兼容的 `images/generations`。地址拼接会自己判断版本段：

  | 你填的 base | 实际请求 |
  |---|---|
  | `https://api.openai.com` | `…/v1/images/generations` |
  | `https://api.openai.com/v1` | `…/v1/images/generations`（不会重复） |
  | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `…/compatible-mode/v1/images/generations` |
  | `https://ark.cn-beijing.volces.com/api/v3` | `…/api/v3/images/generations` |
  | `https://open.bigmodel.cn/api/paas/v4` | `…/api/paas/v4/images/generations` |

  配置方式，**首选设置面板**：Settings → Plugins → Galgame 剧情桥，填这几项

  | 设置项 | 说明 |
  |---|---|
  | `comfyUrl` | 本地 ComfyUI 地址，默认 `http://127.0.0.1:8188` |
  | `comfyTemplate` | `sdxl` / `zimage` |
  | `comfyCheckpoint` | checkpoint 文件名，留空用模板默认 |
  | `imageApiBaseUrl` | 生图 API 基址 |
  | `imageApiKey` | 生图 API 密钥 |
  | `imageApiModel` | 模型名 |
  | `preferBackend` | `auto` / `comfyui` / `api` |
  | `timeoutMs` | 单张超时，默认 300000 |

  设置优先，其次环境变量，最后内置默认。环境变量写法：

  ```powershell
  $env:GAL_IMAGE_API_BASE  = "https://dashscope.aliyuncs.com/compatible-mode/v1"
  $env:GAL_IMAGE_API_KEY   = "sk-…"
  $env:GAL_IMAGE_API_MODEL = "wanx2.1-t2i-turbo"
  ```

  也可以每次调用时传 `apiBaseUrl` / `apiKey` / `apiModel` 临时覆盖。

  返回 `b64_json` 与返回 `url` 两种都支持（后者会二跳下载）。

`backend: "auto"`（默认）会先探 ComfyUI，在线就用它，否则落到 API。

## 素材清单格式

`assets/.manifest.json` 的形状从 Studio 1.11.0 的校验代码还原，两条硬规则：

```json
{
  "version": 1,
  "entries": {
    "<文件内容 MD5，32 位 hex>": { "path": "characters/林昭.png", "size": 607332, "updatedAt": 1795878803816 }
  }
}
```

1. **键必须是文件内容的 MD5** — Studio 会重算校验，对不上就当资源不存在。
2. **`path` 首段必须在白名单**：`backgrounds` `characters` `dynamic` `ui` `particles` `transitions` `bgm` `se` `voice` `fonts` `video`（复数）。`background` 和 `cg` 都进 `backgrounds`。


`gal_chat_parse` 支持微信、QQ 导出文本、带时间戳的日志、`昵称：内容` 纯文本、JSON 数组，以及 `source: "session"` 直接读当前会话。

## 给人用：命令行

Host 插件改了要重启 DSH 才加载新代码；CLI 直接调同一套 lib，立刻可用。

```bash
# 聊天记录 → 说话人轮次
node bin/gal-story.mjs chat 聊天记录.txt
node bin/gal-story.mjs chat - --format wechat < 导出.txt

# 剧情树 → 工程
node bin/gal-story.mjs build 剧情树.json --dir ./我的gal --chapter 第一章 --project 名字 --preview
node bin/gal-story.mjs build 第二章.json --dir ./我的gal --chapter 第二章 --mode addChapter

# 校验
node bin/gal-story.mjs check ./我的gal

# 用内置示例树生成一份可打开的演示工程
node bin/gal-story.mjs demo ./演示 --preview
```

`check` 的退出码：`0` 通过，`2` 有 error。

## 剧情树

```json
{
  "start": "n1",
  "nodes": [
    { "id": "n1", "type": "narration", "text": "雨夜，站台的灯忽明忽暗。" },
    { "id": "n2", "type": "say", "speaker": "林昭", "text": "你来了。" },
    { "id": "n3", "type": "choice", "title": "怎么回应", "options": [
      { "text": "留下", "next": "n4" },
      { "text": "离开", "next": "n5" } ] },
    { "id": "n4", "type": "say", "speaker": "我", "text": "我不走了。", "next": "n6" },
    { "id": "n5", "type": "narration", "text": "我转身走进雨里。" },
    { "id": "n6", "type": "end", "text": "雨停了。" }
  ]
}
```

节点类型：`narration`、`say`、`story`（整屏长文）、`comment`、`choice`、`end`、`block`（直通任意原始 block）。

- `id` 可省略，按数组顺序自动命名 `n1、n2…`
- 不带 `next` 的节点顺序接到下一个；`choice` 的每个选项必须写 `next`
- `speaker` 不在角色表里会自动补建角色
- `expression` 只在角色声明过该表情时才写入

## 生成出来的工程

```
<projectDir>/
├─ project.json                                     章节顺序、分辨率、窗口设置
├─ characters.json                                  角色表（id / name / expressions）
├─ chapters/<章节名>.json                             fragments[0] = main，其余是各分支
├─ assets/.manifest.json
├─ ui/@avg.internal.default-shell/choice-dialog.json  选项框 UI
└─ .studio/state.json                                打开时定位到 main 首块
```

`main` 里的 `branch` block 用 `props.choices`（JSON 字符串）记录选项，每项 `{ mode: "jump", text, fragmentId }`。

字段形状对齐 LetsGal Studio 1.11.0 自己保存的工程：`project.json` 52 个字段、`characters.json` 11 个字段、`narration` block 字段集全部一致。

## 两个设计取舍

**分支路径互相隔离。** 每条分支片段结尾写 `endChapter`，跑完即收束本章，不会因为片段顺序执行串到别的分支。代价是「分歧后合流再继续」不会自动发生。

**合流点按路径展开。** 两个分支指向同一节点时，该节点之后的内容在每条路径上各生成一份。体积换确定性，展开上限 20000 个 block。

## 测试

```bash
node test/smoke.mjs                                         # 62 条断言
node test/format-audit.mjs <Studio保存过的工程> <生成的工程>   # 字段级对照
node test/regen-demo.mjs <目标目录>                           # 重新生成演示工程
node test/imagegen.mjs probe                                # 探测 ComfyUI
node test/imagegen.mjs gen <工程目录> "<prompt>" --kind character --template sdxl
node test/api-mock.mjs                                      # 用本地 mock 端点验证 API 路径（不需要真 key）
```

## 许可

MIT
