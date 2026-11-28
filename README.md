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
node test/smoke.mjs                                         # 52 条断言
node test/format-audit.mjs <Studio保存过的工程> <生成的工程>   # 字段级对照
node test/regen-demo.mjs <目标目录>                           # 重新生成演示工程
```

## 许可

MIT
