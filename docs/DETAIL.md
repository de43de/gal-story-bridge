# Galgame 剧情桥

把**聊天内容**变成**能在 LetsGal Studio 里直接打开的 galgame 工程**，连图像素材一起生成。

剧情结构、立绘、背景都能出；音频、字体、视频与 Live2D 不碰。

## 装在哪

- **插件市场** — 在 DSH 的 插件 → Discover 里添加 `https://cdn.jsdelivr.net/gh/de43de/gal-story-bridge@v1.0.2/market/index.json`
- **本地目录** — `dsh plugin add /path/to/gal-story-bridge`，或用 Plugins → Add plugin 指向目录

装完要重启 DSH，Host 侧才会加载新模块。

## 它解决什么

做 galgame 最慢的一段不是写，是把写好的文字搬进编辑器：一句台词一个块、一个分支一个片段、一个片段一个跳转。这个插件把这段变成一次工具调用。

三种素材来源：

1. **和模型聊天**：把这段对话本身当素材（`source: "session"`）。
2. **聊天记录文件**：微信 / QQ 导出文本、带时间戳的日志、`昵称：内容` 的纯文本、JSON 数组。
3. **直接给原文**：把片段贴进参数里。

## 九个工具

前五个在这里展开，其余四个分工如下：

| 工具 | 作用 |
|---|---|
| `gal_draft_append` | 把素材追加进章节草稿（见「章节草稿」一节） |
| `gal_chapter_finalize` | 草稿 → 工程里的一章（见「章节草稿」一节） |
| `gal_settings_probe` | 诊断：读 Host 的 settings 登记了哪些配置项 |
| `gal_preset_probe` | 诊断：读 Host 的 agent preset roster 与每项的 `broken` 原因 |

### `gal_chat_parse`

还原说话人轮次，输出紧凑脚本 + 说话人统计，交给模型改写。

- `path` / `text` / `source: "session"` 三选一
- `format`：`auto`（默认）、`plain`、`wechat`、`qq`、`json`
- `maxChars`：返回脚本字符上限，默认 12000
- `source: "session"` 时还有：`lastTurns`（只取最后 N 条）、`userLabel` / `assistantLabel`（说话人标签，默认「我 / 你」）、`includeAssistant: false`（只收自己说的话）

### `gal_story_build`

把剧情树编译成 LetsGal 工程。

- `mode: "new"` — 新建工程目录（目录需不存在或为空）
- `mode: "addChapter"` — 往已有工程追加一章，自动合并同名角色
- `treeFile` — 剧情树写在 JSON 文件里，避免把整棵树塞进参数；与 `tree` 二选一，两个都给时以 `tree` 为准
- `preview: true` — 顺手返回生成后的剧本摘要（前 40 行），不打开 Studio 也能核对
- 剧情树里带 `characters` 数组时，会当作角色表使用（与 `characters` 参数等效）

剧情树写法：

```json
{
  "start": "n1",
  "nodes": [
    { "id": "n1", "type": "narration", "text": "雨夜，站台的灯忽明忽暗。" },
    { "id": "n2", "type": "say", "speaker": "林昭", "text": "你来了。" },
    { "id": "n3", "type": "choice", "title": "怎么回应", "options": [
      { "text": "留下", "next": "n4" },
      { "text": "离开", "next": "n5" }
    ] },
    { "id": "n4", "type": "say", "speaker": "我", "text": "我不走了。", "next": "n6" },
    { "id": "n5", "type": "narration", "text": "我转身走进雨里。" },
    { "id": "n6", "type": "end", "text": "雨停了。" }
  ]
}
```

节点类型：`narration`、`say`、`story`（整屏长文）、`comment`、`choice`、`end`、`block`（直通任意原始 block，例如 `{"type":"block","block":{"type":"camera","props":{"zoom":"1.2"}}}`）。

`id` 可省略（按数组顺序自动命名）。没有 `next` 的节点顺序接到下一个。

### 变量分支

`choice` 的每个选项支持三个额外字段：

```json
{ "text": "认真听", "ops": [{ "key": "林昭好感", "op": "+=", "value": 2 }] }
{ "text": "留下",   "next": "n3", "when": "林昭好感 >= 3" }
{ "text": "离开",   "next": "n4", "default": true }
```

| 写法 | 结果 |
|---|---|
| 无 `next` + 有 `ops` | `mode: "vars"` + `varOps[]`，选完只改变量、不跳转 |
| 有 `next` | `mode: "jump"` + 新建片段 |
| `when` | 透传成 `visibleIf` |
| `default: true` | 透传成 `isDefault` |

`ops` 一条的结构：`key` 必填；`op` 取 `=` `+=` `-=` `*=` `/=`；左侧给 `value`（字面量）或 `var`（变量）；右侧给 `b` 或 `bVar`，都不给表示无右操作数；`binOp` 取 `+` `-` `*` `/`。

**`ops` 与 `next` 互斥**——LetsGal 的 jump 选项装不下变量操作，同时写会忽略 `ops` 并警告。`when` 的表达式语法由 Studio 解释，插件只透传。

两个细节：

- **`expression` 只在角色声明过这个表情时才会写入。** 角色表里 `expressions: ["微笑"]` 之后，`"expression": "微笑"` 才会进 `props`；没声明的会被省略并给出警告，否则 Studio 会去找一个不存在的表情资源。
- **`speaker` 不在角色表里会自动补建角色**（带 uuid），所以先随手写名字也能跑；补建的角色没有表情，需要你在 Studio 里补。

### `gal_project_check`

校验章节文件、`main` 片段、`branch` / `if` / `callFragment` 的 `fragmentId`、`dialogue` 的 `characterId` 是否能解析，并返回章节与角色概览。

还会报两类结构问题：**空片段**（没有任何 block）和**孤立片段**（没有任何 branch / if / callFragment 指向它，玩家走不到）。两者都只是 warn，不影响 `ok`。

### `gal_image_backends`

探测生图后端：本地 ComfyUI 的在线状态、显存、可用 checkpoint，以及已配置的生图 API。生图前先跑它。

### `gal_gen_image`

生成图像素材并直接落进工程：按 `kind` 写进 `assets` 的对应白名单目录，并登记进 `assets/.manifest.json`。

| 参数 | 说明 |
|---|---|
| `projectDir` / `prompt` | 必填 |
| `kind` | `background` `character` `cg` `ui` `particle` `transition` `dynamic`，决定目录 |
| `backend` | `auto`（默认）/ `comfyui` / `api` |
| `template` | `sdxl`（832×1216，28 步）/ `zimage`（1024×1024，8 步） |
| `negative` / `width` / `height` / `seed` / `steps` / `cfg` / `checkpoint` | 覆盖模板默认值 |
| `count` | 张数，最多 4 |

后端来源：

- **ComfyUI** — 默认 `http://127.0.0.1:8188`，可用 `comfyUrl` 或环境变量 `COMFYUI_URL` 覆盖。
- **生图 API** — OpenAI 兼容的 `POST /v1/images/generations`。

配置优先级：**DSH 设置面板 → 环境变量 → 内置默认**。

设置面板在 **Settings → Plugins → Galgame 剧情桥**，字段：`imageGenEnabled`（AI 生图总开关）、`comfyUrl`、`comfyTemplate`、`comfyCheckpoint`、`imageApiBaseUrl`、`imageApiKey`、`imageApiModel`、`preferBackend`、`timeoutMs`，以及通用 HTTP 后端的 `imageHttpMode`、`imageHttpMethod`、`imageHttpPath`、`imageHttpHeaders`、`imageHttpBody`、`imageHttpResponseType`、`imageHttpPick`、`imageHttpResponsePick`、`imageHttpPollPath`、`imageHttpPollInterval`、`imageHttpImagePick`、`imageHttpImagePath`，共二十一项。

环境变量：`GAL_IMAGE_API_BASE` / `GAL_IMAGE_API_KEY` / `GAL_IMAGE_API_MODEL`（回退 `OPENAI_BASE_URL` / `OPENAI_API_KEY`）、`COMFYUI_URL`。

`imageApiKey` 会以明文存进 profile 的 patch 层，和 DSH 里其它插件的密钥一个待遇——介意的话就用环境变量，别写进设置。

## 配置

两个入口，改的是同一份配置：会话头部的「Gal 创作」tab（和「对话」「上下文」并排），以及插件详情页的 Config 表单。

二十一项配置：AI 生图开关，ComfyUI 地址 / 工作流模板 / checkpoint 文件名，生图 API 基址 / 密钥 / 模型 / 默认后端 / 单张超时，以及通用 HTTP 后端的七项请求形状与五项轮询参数。

优先级是工具参数 → Config 表单 → 环境变量 → 默认值。

插件的每条出图请求都带超时：`timeoutMs` 对 ComfyUI 专用路径、通用 HTTP 路径、OpenAI 兼容路径一视同仁，后端卡住不会把工具调用一起挂死。轮询（poll）模式下，`404/408/425/429` 视为「还没好」继续等，其余 4xx 直接判错并提示检查 `imageHttpPollPath`——路径填错不该表现成「轮询超时」。连续 8 次拿不到可用响应同样提前收手。

插件用 `@deepseek-ai/schemastery` 声明这二十一项，DSH 据此在插件详情里生成表单并校验取值。这里踩过一次坑：用 zod 声明的 Config 会被判 `unsupported`，结果是整个插件行不激活、全部工具消失——Config 的格式是插件加载的硬门槛。

## 章节草稿：聊够了直接成章

用户的期望是「正常聊十几轮，然后得到一章」。所以草稿不是可选项，是主路径。

两个工具：

| 工具 | 作用 |
|---|---|
| `gal_draft_append` | 把素材（`turns` 或 `source:"session"`）追加进草稿 |
| `gal_chapter_finalize` | 草稿 → 编译 → 写盘 → 校验 → 回剧本摘要 |

草稿位置 `<工程>/.gal-drafts/<章名>.json`，纯文本、可手改。放在工程内是为了跟着工程走；避开 `.studio/` 是因为那里由 Studio 自己管，避开 `assets/` 是因为资源清单只认白名单目录。

**它是唯一能跨会话的东西**。`sessionTurns` 只读当前会话，上下文被 compact 之后被压掉的部分读不回来。草稿落盘 = 素材不会丢。

就绪判据不看轮数，看「场景 + 具名角色 + 叙事量」三样；`readiness.reasons` 会说明还缺什么。助手只在齐了之后提议一次，不重复推销。

草稿是**扁平线性**的，不含分支。不给 `tree` 时成章结果没有跳转语义（返回 `linearOnly: true`）；要分支就在 `tree` 里显式写 `choice`。这样 `ops` 与 `next` 互斥那类限制永远不会经由草稿产生。

## 素材清单格式

`assets/.manifest.json` 的形状是从 Studio 1.11.0 的校验代码还原出来的，两条硬规则：

```json
{
  "version": 1,
  "entries": {
    "<文件内容 MD5，32 位小写 hex>": {
      "path": "characters/林昭.png",
      "size": 607332,
      "updatedAt": 1795878803816
    }
  }
}
```

1. **键必须是文件内容的 MD5**。Studio 按 hash 索引资源，还会重算校验；文件被改过、hash 对不上，就当这份资源不存在。
2. **`path` 相对 `assets/`，第一段必须在白名单里**：`backgrounds` `characters` `dynamic` `ui` `particles` `transitions` `bgm` `se` `voice` `fonts` `video`（注意是复数）。不在白名单的 path，整条被丢弃。

所以 `kind` 与目录不是一一对应：`background` 和 `cg` 都进 `backgrounds`。

## 生成出来的工程长什么样

```
<projectDir>/
├─ project.json                                    章节顺序、分辨率、窗口设置
├─ characters.json                                 角色表（id / name / expressions）
├─ chapters/<章节名>.json                            id + name + fragments[]
│    fragments[0] = main                            线性开场
│    fragments[1..] = 分支A_留下 / 分支B_离开 …      每个选项一条独立片段
├─ assets/.manifest.json
├─ ui/@avg.internal.default-shell/choice-dialog.json  选项框 UI（青绿玻璃风）
└─ .studio/state.json                               打开时定位到 main 第一个块
```

`main` 里的 `branch` block 用 `props.choices`（JSON 字符串）记录选项，每项 `{ mode: "jump", text, fragmentId }`。

## 两个设计取舍

**分支路径互相隔离。** 每条分支片段在结尾写 `endChapter`，所以一条分支跑完就收束本章，不会因为片段顺序执行而串到别的分支上。

**合流点共享片段。** 多个选项指向同一节点时，它们共享同一个片段，后续内容只生成一份，片段名标成 `合流_<节点id>`，`stats.merged` 记录合流次数。上限仍是 20000 个 block，但不再因为按路径复制而轻易触顶。

## 边界

- 音频、字体、视频、Live2D 素材不由本插件生成。`sound` / `scene` 这类需要资源 id 的 block 用 `block` 直通，自己填已有的 id。
- 不会改动已存在的其它章节；`addChapter` 只追加。
- 章节重名会自动加时间戳后缀并给出警告。

## 测试

```bash
node test/smoke.mjs           # 120 条：剧情树编译、变量分支、工程读写、校验、会话读取、资源清单、草稿、分镜
node test/tools.mjs           #  34 条：9 个工具的 execute 各跑一次、配置字段三处一致性、生图开关
node test/api-mock.mjs        #  20 条：本地 mock 端点验证生图 API 路径（不需要真 key）
node test/config.mjs          #  35 条：Config 加载与字段投影
node test/http-provider.mjs   #  21 条：通用 HTTP 执行器（once / poll / 轮询失败策略）
```

合计 230 条断言。`format-audit` 用来把生成的工程与 Studio 自己保存过的工程做逐字段对照。

工具实现住在 `tools/<name>.js`（每个文件自带注册与 execute），`index.js` 只负责 Config、配置解析和把它们装起来；`lib/` 是与宿主无关的纯逻辑，CLI 直接复用。

## 不重启也能用：CLI

Host 插件改动要重启 DSH 才加载新代码，但整套逻辑是独立的 `lib/`，命令行入口直接调它：

```bash
node bin/gal-story.mjs chat 聊天记录.txt
node bin/gal-story.mjs build 剧情树.json --dir ./我的gal --chapter 第一章
node bin/gal-story.mjs build 第二章.json --dir ./我的gal --chapter 第二章 --mode addChapter
node bin/gal-story.mjs check ./我的gal
node bin/gal-story.mjs demo ./演示
node bin/gal-story.mjs image ./我的gal "1girl, silver hair" --kind character --template sdxl
node bin/gal-story.mjs image ./我的gal "rainy station" --kind background --w 1024 --h 576 --steps 8
```

`chat` 把脚本打到 stdout、统计打到 stderr，可以直接接管道。`check` 的退出码：`0` 通过，`2` 有 error。`image` 自动挑后端：ComfyUI 在线就用它，否则用 `GAL_IMAGE_API_*` 配置的 API。

剧情树 JSON 里可以带 `characters`、`resolution`、`title`、`description`，CLI 会读出来。

## 怎么验收

生成完之后用 `gal_project_check` 跑一次，`ok: true` 且没有 error 就说明引用闭合。

到 Studio 里再确认一次：打开 LetsGal Studio →「打开工程」→ 选生成出来的目录。应当能看到 `main` 片段里的旁白与台词，分支片段出现在剧情树里，`branch` block 展开成可点的选项列表。

**改了插件代码之后要重启 DSH。** Host 侧是普通的 ESM 模块，运行中的进程会一直用加载时的那一代代码；只改 `lib/*.js` 不重启，工具行为还是旧的。

## 会话模式读的是哪条 API

`source:"session"` 走 `session.surface.nodes`（seq 数组）+ `session.eventAt(seq)`，正文取 `event.data.content` 里 `type: "text"` 的块。**没有 `session.events` 这种东西**——按那个写会永远读到空。

两种消息的 data 形状不一样，这点最容易写错：

```
'user/message'      → data 就是 UserMessage 本身        → data.content
'assistant/message' → data 是 { turn, step, message }   → data.message.content
```

注入过滤的判据是 **`source.kind` 存在且不等于 `'user'`**。`'user'` 才是用户本人在说话；记忆插件和 profile 注入会带自定义 kind（如 `'feed-the-seek-profile'`）。按「kind 存在就跳过」写，会把用户自己的话全部丢掉——这个坑踩过一次。

说话人标签默认是「我 / 你」，可在调用时改成角色名。

## 格式对齐情况

`project.json`（52 个字段）与 `characters.json`（11 个字段）和 Studio 自己保存的工程逐字段一致，`narration` block 的字段集也一致（含 `props.voiceHash` 空串——那是 TTS 运行时回填位，Studio 落盘时会写空值）。`dialogue` / `branch` / `endChapter` 依据 Studio 1.11.0 内嵌的 block schema 生成，字段取自 schema 声明：`branch` 的 `choices` 是 JSON 字符串，每项 `{ mode, text, fragmentId }`；`branch` 不带 `content`（schema 里 `content: "none"`）。

