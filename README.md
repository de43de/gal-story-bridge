# @local/gal-story-bridge

把聊天对话或聊天记录编译成 LetsGal Studio 工程（只处理剧情树）。

## 给 agent 用：三个工具

- `gal_chat_parse` — 解析聊天记录，还原说话人轮次
- `gal_story_build` — 剧情树 → LetsGal 工程（新建 / 追加章节）
- `gal_project_check` — 校验 fragment 与 character 引用完整性

## 给人用：命令行

Host 插件改了要重启 DSH 才加载新代码；CLI 直接调同一套 lib，立刻可用。

```bash
# 聊天记录 → 说话人轮次
node bin/gal-story.mjs chat 聊天记录.txt
node bin/gal-story.mjs chat - --format wechat < 导出.txt

# 剧情树 → 工程
node bin/gal-story.mjs build 剧情树.json --dir ./我的gal --chapter 第一章 --project 名字
node bin/gal-story.mjs build 第二章.json --dir ./我的gal --chapter 第二章 --mode addChapter

# 校验
node bin/gal-story.mjs check ./我的gal

# 用内置示例树生成一份可打开的演示工程
node bin/gal-story.mjs demo ./演示
```

剧情树里可以带 `characters` / `resolution` / `title` / `description`，CLI 会读。

## 测试

```bash
node test/smoke.mjs                                         # 44 条断言
node test/format-audit.mjs <Studio保存过的工程> <生成的工程>   # 字段级对照
```

详见 `docs/DETAIL.md`。
