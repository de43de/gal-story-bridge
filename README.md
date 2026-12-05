# Galgame 剧情桥 · gal-story-bridge

把聊天对话、聊天记录或一段大纲，变成**能在 LetsGal Studio 里直接打开的 galgame 工程**。

剧情结构（旁白、台词、分支、片段）和图像素材都能生成——**音频和 Live2D 不碰**。

DeepSeek Harness 插件 + 独立 CLI，两者共用同一套 `lib/`。

## 安装

### 从插件市场

在 DSH 的 **插件 → Discover** 里添加索引：

```
https://cdn.jsdelivr.net/gh/de43de/gal-story-bridge@v1.0.2/market/index.json
```

三种 ref 写法：

- `@v1.0.2` — 版本固定，内容不可变（推荐）
- `@main` — 跟随最新，但 jsDelivr 对分支有约 12 小时缓存
- `@<commit>` — 7 位 commit sha，刚发布就想拿到最新版时用它

### 直接装

```bash
dsh plugin add /path/to/gal-story-bridge
```

或在 DSH 里 **Plugins → Add plugin** 指向这个目录。装完重启 DSH，Host 侧才加载新模块。

## 配置

两个入口，改的是同一份配置：

- **会话头部的「Gal 创作」页签**（和「对话」「上下文」并排）——点开就是表单，保存立即生效
- **插件详情页的 Config 表单**

页签本身在所有会话都可见，但**内容只在「Gal 创作」预设下渲染**；其它预设里点进去是一行引导 + 当前预设名。（DSH 的 `conversation.view` 注册是全局的，做不到按会话隐藏按钮；组件里读不到预设时会放行，避免锁死。）

共 21 项，界面上分四组。

**端点**

| 配置项 | 默认 | 说明 |
|---|---|---|
| `imageGenEnabled` | `true` | **AI 生图总开关**。关掉后 `gal_gen_image` / `gal_image_backends` 直接说明未开启，不探测、不联网、不写 `assets/`；剧情结构照常产出 |
| `imageApiBaseUrl` | 空 | 生图端点基址，本地或远端都填这里 |
| `imageApiKey` | 空 | 留空则不发认证头 |
| `imageApiModel` | `gpt-image-1` | 服务要求 `model` 字段时才需要 |
| `preferBackend` | `auto` | `auto` / `comfyui` / `http` / `api` |
| `timeoutMs` | `300000` | 单张出图超时（毫秒） |

**通用 HTTP**

| 配置项 | 说明 |
|---|---|
| `imageHttpMode` | `once`（一次请求出图）/ `poll`（提交后轮询） |
| `imageHttpMethod` | `POST` / `GET` / `PUT` |
| `imageHttpPath` | 提交路径，如 `/images/generations`、`/prompt` |
| `imageHttpHeaders` | 请求头 JSON 模板 |
| `imageHttpBody` | 请求体 JSON 模板 |
| `imageHttpResponseType` | `json`（按 pick 取图）/ `binary`（响应体就是图） |
| `imageHttpPick` | once 模式的取图路径，如 `data[0].b64_json` |

**轮询（poll）**

| 配置项 | 说明 |
|---|---|
| `imageHttpResponsePick` | 从提交响应里取任务 id，如 `prompt_id` |
| `imageHttpPollPath` | 轮询路径，如 `/history/{{id}}` |
| `imageHttpPollInterval` | 轮询间隔（毫秒），默认 800 |
| `imageHttpImagePick` | 从轮询结果取图条目，如 `{{id}}.outputs.*.images[0]` |
| `imageHttpImagePath` | 由图条目拼下载地址 |

**ComfyUI 专用（旧，保留兼容）**

| 配置项 | 说明 |
|---|---|
| `comfyUrl` | ComfyUI 地址 |
| `comfyTemplate` | `sdxl` / `zimage` |
| `comfyCheckpoint` | checkpoint 文件名，留空用模板默认 |

优先级：工具参数 > Config 表单 > 环境变量 > 默认值。

## 九个工具

| 工具 | 作用 |
|---|---|
| `gal_chat_parse` | 读聊天记录（文件 / 原文 / 当前会话），还原说话人轮次 |
| `gal_draft_append` | 把素材追加进章节草稿（跨轮次、跨会话持久） |
| `gal_chapter_finalize` | 草稿 → 工程里的一章，编译 + 校验 + 回剧本摘要 |
| `gal_story_build` | 剧情树 → LetsGal 工程（新建 / 追加章节），无草稿的快路径 |
| `gal_project_check` | 校验章节、片段、角色引用的完整性 |
| `gal_image_backends` | 探测可用的生图后端 |
| `gal_gen_image` | 生成图像素材，落进 `assets/` 并登记进清单 |
| `gal_settings_probe` | 诊断：读 Host 登记了哪些配置项 |
| `gal_preset_probe` | 诊断：读 agent preset roster 与激活失败原因 |

## Gal 创作模式（Agent preset）

仓库里带了一个 agent preset。装进 DSH 之后，新建会话时它会和其它预设并列出现在选择器里，名字叫 **Gal 创作**。

```bash
dsh plugin add /path/to/presets/gal
```

它做三件事：

- 给 agent 一段 galgame 创作的系统提示：工作流顺序、写作约定（一句台词一个 block、分支互斥规则）、边界（不碰音频与 Live2D、不编造世界观）
- 挂上本插件的工具
- 配好文件读写、搜索、web、todo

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

节点类型：`narration`、`say`、`story`（整屏长文）、`comment`、`choice`、`setvar`（改变量）、`end`、`block`（直通任意原始 block）。

- `id` 可省略，按数组顺序自动命名 `n1、n2…`
- 不带 `next` 的节点顺序接到下一个
- `speaker` 不在角色表里会自动补建角色
- `expression` 只在角色声明过该表情时才写入

### 独立变量赋值

不依附选项的变量操作，编译成 Studio 的 `setver` block：

```json
{ "id": "n5", "type": "setvar", "key": "林昭好感", "op": "+=", "value": 2 }
{ "id": "n6", "type": "setvar", "key": "hp", "op": "=", "aVar": "hp", "binOp": "-", "b": 5 }
{ "id": "n7", "type": "setvar", "key": "称号", "op": "=", "value": "旅人" }
```

- `op` 取值 `=` `+=` `-=` `*=` `/=`；用二元式（给了 `b` 或 `bVar`）时 `op` 自动归为 `=` 并带上 `binOp`
- 左侧：给 `value` 是字面量，给 `aVar` 是取另一个变量
- 右侧：给 `b` 是字面量，给 `bVar` 是变量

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
> `when` 的表达式语法由 Studio 解释，插件只做透传。如果 Studio 提示条件表达式有问题，按它给的写法调整那一行即可。

`gal_story_build` 另外支持 `treeFile`（剧情树走文件，避免超长参数）和 `preview: true`（返回剧本摘要）。

## 写作指南

这一节跟技术无关，是写起来的手感。

### 一章多长

参考量级（`main` 的 block 数）：

| 体量 | block 数 | 镜头（片段）数 | 适合 |
|---|---|---|---|
| 短章 | 10–20 | 1–2 | 一个场景、一次对话、一个转折 |
| 常规 | 20–50 | 2–5 | 两三个场景推进，带一次选择 |
| 长章 | 50–100 | 5–8 | 多线推进，或一章里两次以上分岔 |

超过 8 个镜头通常说明该拆章。**一个 block 只装一句台词或一段旁白**，所以上面的数字基本等于「多少句话」。

真正决定长度的不是句数，是**这一章有没有走完一个完整的起承转合**。攒草稿时 `readiness` 只看「场景 + 具名角色 + 叙事量」，不看你写了多少——它是最低线，不是标准。

### 角色表

```json
{
  "characters": [
    { "name": "林昭", "expressions": ["平静", "动摇", "微笑"] },
    { "name": "我" }
  ]
}
```

- **`name` 要唯一**。同名只保留第一个，后面出现的会被丢掉。
- **`expressions` 是表情白名单**。`say` 节点写 `expression: "动摇"` 时，只有这个列表里有「动摇」才会写进工程；没声明就静默省略，只留一条警告。想让某个角色有表情，先把名字列出来。
- **名字要和台词里的 `speaker` 完全一致**。写「林昭」和「小昭」会变成两个角色，共用一张立绘也救不回来。
- 追加章节时，工程里已有的角色按名字复用原 id，不会重复建。

### 表情立绘

两步走：

1. 在角色表里声明表情名：

```json
{ "name": "林昭", "expressions": ["平静", "动摇", "微笑"] }
```

2. 按表情出图：

```bash
gal_gen_image(projectDir="…/雨夜站台", prompt="1girl, silver hair, uneasy expression, …",
              kind="character", expression="动摇")
```

`expression` 会进默认文件名——`character-动摇-<时间戳>.png`，同一角色不同表情一眼分得开。想更直观就把角色名也写进 `name`：

```bash
gal_gen_image(…, name="林昭-动摇.png", expression="动摇")
```

资源登记进 `assets/.manifest.json` 后，在 Studio 里把它绑定到角色的这个表情上即可。

### 场景与镜头

场景用 `block` 节点直通 Studio 的 `scene` 指令：

```json
{ "type": "block", "block": { "type": "scene", "props": { "sceneId": "站台-夜" } } }
```

`sceneId` 要指向工程里已有资源的 id——插件不会替你挑图。分镜视图（`storyboard: true`）就是读这个字段来标镜头场景的。

### 分支怎么设计

- **选项数 2–4 个**。五个以上在 Studio 的选项框里会挤，玩家也选不过来。
- **每个选项都要有代价**。纯信息差选项（「问 A」/「问 B」）读起来像调查问卷，不像剧情。
- **要合流就别让分支岔太深**。两个选项各自走五六个节点再汇合，汇合点前后容易读断。常见做法是：分岔只做一两句反应，然后立刻汇合。
- **不给 `next` 的选项就是死路**。它只改变量、不跳转，选完停在原处——想清楚那是你要的（比如「沉默」只扣好感）还是漏写了 `next`。

### 五个常见错误

1. **一句话拆成多个 block**。`{"text": "你来了。"}` 和 `{"text": "我等很久了。"}` 是两次点击；想一次显示完就写成一个 block。
2. **`ops` 和 `next` 写在同一个选项上**。LetsGal 的 jump 选项装不下变量操作，`ops` 会被丢弃并警告。要么只改变量（去掉 `next`），要么只跳转。
3. **节点数组顺序制造的隐形连线**。不带 `next` 的节点会顺序接下一个，所以**分支内容别夹在主线和 `end` 之间**——否则最后一条分支会顺着接下去。用 `type: "end"` 显式收束。
4. **角色名大小写、全半角不一致**。`speaker: "林昭"` 和 `speaker: "林昭 "`（带空格）是两个角色。插件会 trim，但全半角不会替你归一。
5. **分支末尾忘了收束**。没有 `end` 也没有后续节点时，编译器会补 `endChapter`；但如果你希望它汇流到某处，得自己写 `next`。

### 攒草稿时记什么

`gal_draft_append` 收的是 `{ kind: "say" | "narration", speaker?, text }`。

- **值得记**：有信息量的对白、场景转换、情绪拐点、明确的设定（谁在哪、为什么）
- **不用记**：助手自己的解释、工具调用的来龙去脉、写成「好的」「嗯」的纯确认
- 记的时候**保留原始说法**，别急着润色成书面语——成章前那一遍统一改，比逐句改省事

## 章节草稿：聊够了直接成章

目标是**你只管聊**。助手在对话里发现可用素材就静默记进草稿，攒够了提议成章，你点头它落盘。

```bash
gal_draft_append(projectDir="…/雨夜站台", chapterName="第一话", source="session", lastTurns=20)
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

**为什么要落盘**：会话上下文是有窗口的，聊久了早期内容会被裁掉。草稿是跨轮次、跨会话唯一的持久副本——今天聊 5 轮、明天聊 8 轮，靠的就是它。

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

### 两种执行方式

所有后端都走同一个 `generateImages()`，按 `imageHttpMode` 分派：

| mode | 语义 | 典型服务 |
|---|---|---|
| **`once`** | 一次请求直接返回图 | SD WebUI、OpenAI 兼容接口、各种中转站 |
| **`poll`** | 先提交拿任务 id，再轮询取结果 | ComfyUI 这类异步服务 |

代码里不含任何厂商名字，请求形状全由配置决定：

| 配置项 | 例子 |
|---|---|
| `imageHttpMethod` | `POST` |
| `imageHttpPath` | `/v1/images/generations` |
| `imageHttpHeaders` | `{"Authorization":"Bearer {{key}}"}` |
| `imageHttpBody` | `{"prompt":"{{prompt}}","size":"{{size}}","n":{{n}}}` |
| `imageHttpResponseType` | `json` / `binary` |
| `imageHttpPick` | `data[0].b64_json` |
| `imageHttpMode` | `once`（默认）或 `poll` |

模板变量：`prompt` `negative` `size` `width` `height` `n` `model` `key` `baseUrl` `seed`。

`responseType: json` 时按 `pick` 取值，取到的字符串自动判断成图源：`https://…` 下载、`data:image/…` 去头解码、纯 base64 直接解码。`responseType: binary` 直接拿响应体当图片。

**本地不必是 ComfyUI，ComfyUI 也不特殊。** 两者走同一套机制，区别只在配置：

<details>
<summary>SD WebUI（127.0.0.1:7860）— once 模式</summary>

```
imageHttpMode          once
imageApiBaseUrl        http://127.0.0.1:7860
imageHttpPath          /sdapi/v1/txt2img
imageHttpHeaders       （留空）
imageHttpBody          {"prompt":"{{prompt}}","negative_prompt":"{{negative}}","width":{{width}},"height":{{height}},"steps":28,"batch_size":1}
imageHttpResponseType  json
imageHttpPick          images[0]
```
</details>

<details>
<summary>ComfyUI（127.0.0.1:8188）— poll 模式</summary>

```
imageHttpMode          poll
imageApiBaseUrl        http://127.0.0.1:8188
imageHttpPath          /prompt
imageHttpBody          {"prompt": {……工作流 JSON，文本节点里写 {{prompt}} ……}}
imageHttpResponsePick  prompt_id
imageHttpPollPath      /history/{{id}}
imageHttpPollInterval  800
imageHttpImagePick     {{id}}.outputs.*.images[0]
imageHttpImagePath     /view?filename={{filename}}&subfolder={{subfolder}}&type={{type}}
```

`imageHttpImagePick` 里的 `*` 是通配：ComfyUI 把结果按节点 id 摊在 `outputs` 下，通配会把每个节点的 `images[0]` 收集起来。
</details>

<details>
<summary>OpenAI 兼容 / 中转站 — once 模式</summary>

```
imageHttpMode          once
imageApiBaseUrl        https://api.example.com/v1
imageHttpPath          /images/generations
imageHttpHeaders       {"Authorization":"Bearer {{key}}"}
imageHttpBody          {"model":"{{model}}","prompt":"{{prompt}}","n":{{n}},"size":"{{size}}"}
imageHttpResponseType  json
imageHttpPick          data[0].b64_json
```
</details>

<details>
<summary>直接返回图片字节 — once 模式</summary>

```
imageHttpMode          once
imageApiBaseUrl        https://api.example.com
imageHttpPath          /generate
imageHttpHeaders       {"Authorization":"Bearer {{key}}"}
imageHttpBody          {"prompt":"{{prompt}}"}
imageHttpResponseType  binary
```
</details>

### 一条兼容路径

`preferBackend: "comfyui"` 保留的是插件早期的专用实现——内置 SDXL / Z-Image 工作流，走 `/prompt` 提交、`/history` 轮询、`/view` 取图。它只在填了 `comfyUrl` 时启用。

新配置建议直接用 `http` + `poll`，两者能力等价，而且协议细节都在你手上：

| template | 默认尺寸 | 步数 |
|---|---|---|
| `sdxl` | 832×1216 | 28 |
| `zimage` | 1024×1024 | 8 |

（这两个模板名只对兼容路径有效。走 `http` + `poll` 时，工作流 JSON 由 `imageHttpBody` 提供。）

`backend: "auto"` 的挑选顺序：**ComfyUI 在线 → 配了 `imageApiBaseUrl` + `imageHttpPath` 走通用 HTTP → 只填基址走旧的 OpenAI 兼容路径**。

密钥写在 Config 里会存进 profile 的配置层。不想落盘就用环境变量：

```powershell
$env:GAL_IMAGE_API_BASE  = "https://api.example.com/v1"
$env:GAL_IMAGE_API_KEY   = "sk-…"
$env:GAL_IMAGE_API_MODEL = "your-model"
```

## 给人用：命令行

CLI 直接调同一套 lib，不依赖 DSH 运行中的插件。

```bash
# 聊天记录 → 说话人轮次
node bin/gal-story.mjs chat 聊天记录.txt
node bin/gal-story.mjs chat - --format wechat < 导出.txt

# 剧情树 → 工程
node bin/gal-story.mjs build 剧情树.json --dir ./我的gal --chapter 第一章 --project 名字 --preview
node bin/gal-story.mjs build 第二章.json --dir ./我的gal --chapter 第二章 --mode addChapter

# 校验
node bin/gal-story.mjs check ./我的gal

# 生图（自动挑后端：ComfyUI 在线 → 通用 HTTP → 旧 OpenAI 兼容路径）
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

字段形状对齐 LetsGal Studio 1.11.0 保存的工程：`project.json`、`characters.json`、各类 block 的字段集与它自己写出来的一致。

## 素材清单格式

`assets/.manifest.json` 的形状照 Studio 的约定来，两条硬规则：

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

**分支路径互相隔离。** 每条分支片段结尾写 `endChapter`，跑完即收束本章，不会因为片段顺序执行串到别的分支。

**合流分两种情况。**

选项直接指向同一节点时，它们共享**同一个片段**，后续内容只生成一份，片段名标成 `合流_<节点id>`，`stats.merged` 记次数。

半路汇合（`A→n10→n11` 与 `B→n20→n11` 在 n11 汇合）用 `callFragment`——Studio 的 gosub 指令，跑完子流程回到调用点之后继续。合流点会被预扫描入度识别出来，切成**独立片段**：

```
分支A → [左边台词, callFragment(合流_n11), endChapter]
分支B → [右边台词, callFragment(合流_n11), endChapter]
合流_n11 → [汇合点, ...]        内容只有一份，且不带 endChapter（否则回不来）
```

预扫描是必需的：一个节点可能因为数组顺序连接而意外成为合流点，只靠跳转来源判断会漏。

**为什么合流片段不能有 endChapter。** 被 `callFragment` 调用的片段如果以 `endChapter` 结尾，调用方就回不去了——所以这类片段由编译器统一跳过收束，其余片段才补 `endChapter`。

## 边界

- 音频、字体、视频、Live2D 素材不由本插件生成；`sound` / `scene` 这类需要资源 id 的 block 用 `block` 直通，自己填已有的 id。
- 不改动已存在的其它章节；`addChapter` 只追加。
- 章节重名会自动加时间戳后缀并给出警告。

## 测试

```bash
node test/smoke.mjs           # 120 条：剧情树编译、分支合流、变量、工程读写、校验、会话读取、资源清单、草稿、分镜
node test/tools.mjs          #  34 条：9 个工具的 execute 各跑一次（mock ctx + 临时工程）、配置字段三处一致性、生图开关
node test/api-mock.mjs        #  20 条：OpenAI 兼容路径的 mock 端点
node test/config.mjs          #  35 条：Config 二十一项的结构、默认值与 volatile 标记
node test/http-provider.mjs   #  21 条：通用 HTTP 执行器——once / poll / 模板渲染 / 取图判定 / 报错 / 轮询失败策略
```

也可以用 `npm test` 一次跑完四套；`npm run check` 跑装前清单自检。

需要手工喂参数的一次性工具（不在回归里）：

```bash
node test/format-audit.mjs <Studio保存过的工程> <生成的工程>   # 字段级对照
node test/regen-demo.mjs <目标目录>                           # 重新生成演示工程
node test/imagegen.mjs probe                                  # 探测 ComfyUI
```

合计 230 条断言，全部不依赖真实 API。

## 许可

MIT
