# Galgame 剧情桥 · gal-story-bridge

把聊天对话、聊天记录或一段大纲，变成**能在 LetsGal Studio 里直接打开的 galgame 工程**。

剧情结构（旁白、台词、分支、片段）和图像素材都能生成——**音频和 Live2D 不碰**。

DeepSeek Harness 插件 + 独立 CLI，两者共用同一套 `lib/`。

## 安装

### 从插件市场

在 DSH 的 **插件 → Discover** 里添加索引：

```
https://cdn.jsdelivr.net/gh/de43de/gal-story-bridge@v0.8.0/market/index.json
```

> 三种写法，按需要挑：
> - `@v0.8.0` — 版本固定，内容不可变（推荐）
> - `@main` — 跟随最新，但 jsDelivr 对分支有约 12 小时缓存
> - `@<commit>` — 换成 7 位 commit sha，刚发布就想拿到最新版时用它（CDN 对新 tag 有几十秒索引延迟）

### 直接装

```bash
dsh plugin add /path/to/gal-story-bridge
```

或在 DSH 里 **Plugins → Add plugin** 指向这个目录。装完要重启 DSH，Host 侧才加载新模块。

### 装前自检（别跳过）

声明了 `dsh.client` 却没在 `exports` 里给 `./client`，后果**不是**这个插件不工作，而是 **DSH 整体启动失败**——必需的 client modules 插件激活不了，整机起不来。

装任何插件前先跑：

```powershell
node tools/check-plugin-manifest.mjs <插件目录>
```

看到 `verdict: 清单通过` 再装；出现 `CLIENT_EXPORT_MISSING` 一律先修。

三条硬规则：

```
声明 dsh.client  ⇒  exports 必须含 "./client"，且文件真实存在
声明 dsh.bundle  ⇒  dsh.bundle.patch 指向的 cordis.patch.yml 必须存在
有 exports["."] 或 main，能被解析到真实入口文件
```

## 设置页

装好后 **设置 → Gal 创作** 是独立的一页（和「桌宠配置」「大肥鱼饲养手册」并列），不用再翻到插件详情里找：

| 配置项 | 默认 | 说明 |
|---|---|---|
| ComfyUI 地址 | `http://127.0.0.1:8188` | 本地绘图台 |
| 工作流模板 | `sdxl` | Illustrious-XL 或 Z-Image-Turbo |
| Checkpoint 文件名 | 空 | 留空用模板默认 |
| 生图 API 基址 | 空 | 如 `https://api.openai.com/v1` |
| 生图 API 密钥 | 空 | 留空则不修改；存进 profile 配置层 |
| 生图 API 模型 | `gpt-image-1` | |
| 默认后端 | `auto` | 自动 / 本地 ComfyUI / 生图 API |
| 单张出图超时 | `300000` | 毫秒 |

页面走 DSH 的 settings Remote（`describe` 读、`update` 写），和插件详情页里的表单是同一份配置，改哪边都生效。设置优先于环境变量。

## 八个工具

| 工具 | 作用 |
|---|---|
| `gal_chat_parse` | 读聊天记录（文件 / 原文 / 当前会话），还原说话人轮次 |
| `gal_draft_append` | 把素材追加进章节草稿（跨轮次、跨会话持久） |
| `gal_chapter_finalize` | 草稿 → 工程里的一章，编译 + 校验 + 回剧本摘要 |
| `gal_story_build` | 剧情树 → LetsGal 工程（新建 / 追加章节），无草稿的快路径 |
| `gal_project_check` | 校验章节、片段、角色引用的完整性 |
| `gal_image_backends` | 探测生图后端（ComfyUI 在线状态、显存、checkpoint、已配置的 API） |
| `gal_gen_image` | 生成图像素材，落进 `assets/` 并登记进清单 |
| `gal_preset_probe` | 诊断：读 Host 的 preset roster 与每个 preset 的 `broken` 原文 |

## Gal 创作模式（Agent preset）

仓库里带了一个 agent preset。装进 DSH 之后，新建会话时它会和 standard / ptc / minimal / cordis 并列出现在 preset 选择器里，名字叫 **Gal 创作**。

```bash
# 把 presets/gal 整个目录拷到工作区，然后指向它
dsh plugin add /path/to/presets/gal
```

或者在 DSH 里 **Plugins → Add plugin** 指向 `presets/gal` 目录。装完重启 DSH。

它做三件事：

- 给 agent 一段 galgame 创作的系统提示：工作流顺序、写作约定（一句台词一个 block、分支互斥规则）、边界（不碰音频与 Live2D、不编造世界观）
- 挂上本插件的五个工具
- 配好文件读写、搜索、web、todo，以及精简的 compaction

preset id 是 `gal`。**如果已经装过声明同一个 id 的 bundle，先卸掉旧的**，否则两条声明会抢同一个位置。

## 三条素材来源

`gal_chat_parse` 支持：

1. **和模型聊天** —— `source: "session"` 直接读当前会话，可用 `lastTurns` 截最近 N 条
2. **聊天记录文件** —— 微信 / QQ 导出文本、带时间戳的日志、`昵称：内容` 纯文本、JSON 数组
3. **直接给原文** —— 把片段贴进 `text` 参数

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
- 不带 `next` 的节点顺序接到下一个
- `speaker` 不在角色表里会自动补建角色
- `expression` 只在角色声明过该表情时才写入

### 变量分支（好感度）

选项支持三个额外字段——`ops`（改变量）、`when`（条件显示）、`default`（默认项）：

```json
{ "id": "n2", "type": "choice", "title": "怎么回应", "options": [
  { "text": "认真听", "ops": [{ "key": "林昭好感", "op": "+=", "value": 2 }] },
  { "text": "敷衍",   "ops": [{ "key": "林昭好感", "op": "-=", "value": 1 }] },
  { "text": "留下",   "next": "n3", "when": "林昭好感 >= 3" },
  { "text": "离开",   "next": "n4", "default": true }
] }
```

翻译成 LetsGal 的结构：

| 你写的 | 写进工程 |
|---|---|
| 无 `next` + 有 `ops` | `mode: "vars"` + `varOps[]`，选完只改变量、不跳转 |
| 有 `next` | `mode: "jump"` + 指向新建片段 |
| `when: "林昭好感 >= 3"` | `visibleIf` 原样透传 |
| `default: true` | `isDefault: true` |

`ops` 一条的写法：

```json
{ "key": "林昭好感", "op": "+=", "value": 2 }
{ "key": "hp", "op": "=", "var": "hp", "b": 5, "binOp": "-" }
```

- `op` 取值 `=` `+=` `-=` `*=` `/=`，写错会回退成 `=` 并警告
- 左侧：给 `value` 就是字面量，给 `var` 就是取变量
- 右侧：给 `b` 是字面量，给 `bVar` 是变量，都不给表示没有右操作数
- `binOp` 取值 `+` `-` `*` `/`

> **`ops` 和 `next` 不能同时用。** LetsGal 的 jump 选项装不下变量操作——同时写会忽略 `ops` 并给出警告。要累积变量就去掉 `next`，要跳转就单独用 jump 选项。
>
> `when` 的表达式语法由 Studio 解释，插件只做透传。如果 Studio 提示「条件表达式问题」，按它给的写法调整那一行即可。

`gal_story_build` 另外支持 `treeFile`（剧情树走文件，避免超长参数）和 `preview: true`（返回剧本摘要）。

## 章节草稿：聊够了直接成章

目标是**你只管聊**。助手在对话里发现可用素材就静默记进草稿，攒够了提议成章，你点头它落盘。

```bash
# 助手每次发现素材时自动做（也可手动触发）
gal_draft_append(projectDir="…/雨夜站台", chapterName="第一话", source="session", lastTurns=20)

# 攒够了，成章
gal_chapter_finalize(projectDir="…/雨夜站台", chapterName="第一话", preview=true)
```

草稿存在 `<工程>/.gal-drafts/<章名>.json`——纯文本，你可以直接读、直接改：

```json
{
  "version": 1,
  "chapterName": "第一话",
  "meta": { "scene": "雨夜站台", "characters": ["林昭"], "note": "" },
  "turns": [{ "kind": "say", "speaker": "林昭", "text": "末班车还有十分钟。" }]
}
```

**为什么必须落盘，不能靠模型记忆**：`sessionTurns` 只读当前会话，上下文一旦被 compact，被压缩掉的部分就再也读不回来。草稿是跨轮次、跨会话唯一的持久副本。今天聊 5 轮、明天聊 8 轮，靠的就是它。

**「聊够了」怎么判断**：不数轮数。判据是场景、具名角色、叙事量三者齐了，`readiness.reasons` 会告诉你还差什么。助手只在齐了之后提一句「这已经够一章了，要落成《章名》吗」，不报进度条。

**线性 vs 分支**：不给 `tree` 时按草稿顺序成章，没有分支、没有跳转语义。要分支就在 `tree` 里显式写 `choice`——这样 `ops`/`next` 互斥那类坑永远不会经由草稿产生。返回里的 `linearOnly` 会明确告诉你这次是哪种。

## 生图

素材可以自己画，也可以现场生成。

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

生成完直接写进 `assets/characters/`，登记进 `assets/.manifest.json`，Studio 里立刻可选。

### 两个模板

| template | 模型 | 默认尺寸 | 步数 |
|---|---|---|---|
| `sdxl` | Illustrious-XL-v1.1 | 832×1216 | 28 |
| `zimage` | Z-Image-Turbo Q4_K_M (GGUF) | 1024×1024 | 8 |

### 两个后端

**ComfyUI** — 默认 `http://127.0.0.1:8188`。任何 API 格式的 workflow 都能改，内置的这两份取自 `E:\绘图\_workflows` 里验证过的版本。ComfyUI 自己启动用 `E:\绘图\启动ComfyUI.bat`。

**生图 API** — 任意 OpenAI 兼容的 `images/generations`，`b64_json` 和 `url` 两种返回都支持。地址拼接会自己判断版本段：

| 你填的 base | 实际请求 |
|---|---|
| `https://api.openai.com` | `…/v1/images/generations` |
| `https://api.openai.com/v1` | `…/v1/images/generations`（不会重复） |
| `https://dashscope.aliyuncs.com/compatible-mode/v1` | `…/compatible-mode/v1/images/generations` |
| `https://ark.cn-beijing.volces.com/api/v3` | `…/api/v3/images/generations` |
| `https://open.bigmodel.cn/api/paas/v4` | `…/api/paas/v4/images/generations` |

### 配置

**首选设置面板**：Settings → Plugins → Galgame 剧情桥。

| 设置项 | 默认 | 说明 |
|---|---|---|
| `comfyUrl` | `http://127.0.0.1:8188` | 本地 ComfyUI 地址 |
| `comfyTemplate` | `sdxl` | `sdxl` / `zimage` |
| `comfyCheckpoint` | 空 | 留空用模板默认 |
| `imageApiBaseUrl` | 空 | 生图 API 基址 |
| `imageApiKey` | 空 | 生图 API 密钥 |
| `imageApiModel` | `gpt-image-1` | 模型名 |
| `preferBackend` | `auto` | `auto` / `comfyui` / `api` |
| `timeoutMs` | `300000` | 单张超时毫秒 |

优先级：**设置面板 → 环境变量 → 内置默认**。也可以用环境变量：

```powershell
$env:GAL_IMAGE_API_BASE  = "https://dashscope.aliyuncs.com/compatible-mode/v1"
$env:GAL_IMAGE_API_KEY   = "sk-…"
$env:GAL_IMAGE_API_MODEL = "wanx2.1-t2i-turbo"
```

`backend: "auto"` 会先探 ComfyUI，在线就用它，否则落到 API。每次调用也能传 `apiBaseUrl` / `apiKey` / `apiModel` 临时覆盖。

> `imageApiKey` 写进设置时会以明文存进 profile 的 patch 层（和 DSH 里其它插件一个待遇）。介意就用环境变量。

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

# 生图（自动挑后端：ComfyUI 在线就用它，否则用 API）
node bin/gal-story.mjs image ./我的gal "1girl, silver hair, rainy platform" --kind character --template sdxl
node bin/gal-story.mjs image ./我的gal "rainy station at night" --kind background --w 1024 --h 576 --steps 8

# 用内置示例树生成一份可打开的演示工程
node bin/gal-story.mjs demo ./演示 --preview
```

`check` 的退出码：`0` 通过，`2` 有 error。

## 生成出来的工程

```
<projectDir>/
├─ project.json                                     章节顺序、分辨率、窗口设置
├─ characters.json                                  角色表（id / name / expressions）
├─ chapters/<章节名>.json                             fragments[0] = main，其余是各分支
├─ assets/.manifest.json                             资源清单
├─ assets/<白名单目录>/…                              图像素材
├─ ui/@avg.internal.default-shell/choice-dialog.json  选项框 UI
└─ .studio/state.json                                打开时定位到 main 首块
```

`main` 里的 `branch` block 用 `props.choices`（JSON 字符串）记录选项，每项 `{ mode: "jump", text, fragmentId }`。

字段形状对齐 LetsGal Studio 1.11.0 自己保存的工程：`project.json` 52 个字段、`characters.json` 11 个字段、`narration` block 字段集全部一致。

## 素材清单格式

`assets/.manifest.json` 的形状从 Studio 的校验代码还原，两条硬规则：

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

## 分镜

一个 **fragment 就是一个镜头**——连续时空单元。不做独立的镜头数据结构，它只是阅读视角，落盘仍然是 `chapters/*.json`。

```bash
gal_chapter_finalize(projectDir="…", chapterName="第一话", storyboard=true)
```

```
镜头 1 · 雨夜站台　出场：林昭、我
  末班车还有十分钟。
  林昭：你来了。
  我：我来了。
  ◆ 怎么回应（2 个）

镜头 2 · 站台　出场：林昭
  林昭：那就再站二十分钟。
  — 本章结束 —

共 2 个镜头
```

镜头号、场景名（取自 `scene` block）、出场角色（`dialogue` 去重）都是自动提取的。超过十个镜头通常说明这章该拆。

## 设计取舍

**分支路径互相隔离。** 每条分支片段结尾写 `endChapter`，跑完即收束本章，不会因为片段顺序执行串到别的分支。代价是「分歧后合流再继续」不会自动发生。

**合流点按路径展开。** 两个分支指向同一节点时，该节点之后的内容在每条路径上各生成一份。体积换确定性，展开上限 20000 个 block。

## 边界

- 音频、字体、视频、Live2D 素材不由本插件生成；`sound` / `scene` 这类需要资源 id 的 block 用 `block` 直通，自己填已有的 id。
- 不改动已存在的其它章节；`addChapter` 只追加。
- 章节重名会自动加时间戳后缀并给出警告。

## 测试

```bash
node test/smoke.mjs               # 80 条：剧情树编译、变量分支、工程读写、校验、会话读取、资源清单
node test/api-mock.mjs            # 20 条：本地 mock 端点验证生图 API 路径（不需要真 key）
node test/config.mjs              # 19 条：Config 加载与字段投影
node test/format-audit.mjs <Studio保存过的工程> <生成的工程>   # 字段级对照
node test/regen-demo.mjs <目标目录>                           # 重新生成演示工程
node test/imagegen.mjs probe                                  # 探测 ComfyUI
node test/imagegen.mjs gen <工程目录> "<prompt>" --kind character --template sdxl
```

合计 119 条断言。

## 许可

MIT
