/**
 * 工具层的共用小件：给宿主 tools 返回值的包装、截断、剧情树文档、重名序号。
 *
 * 这些原本写在 index.js 里，拆出工具模块后由各模块按需 import。
 */

/** 剧情树的对象说明，直接进 gal_story_build / gal_chapter_finalize 的参数描述 */
export const TREE_DOC = `剧情树对象：
{
  "start": "n1",
  "nodes": [
    { "id": "n1", "type": "narration", "text": "旁白/环境描写" },
    { "id": "n2", "type": "say", "speaker": "角色名", "text": "台词", "expression": "可选表情名", "position": "left|center-left|center|center-right|right" },
    { "id": "n3", "type": "choice", "title": "分支标题", "options": [
        { "text": "选项 A", "next": "n4" },
        { "text": "选项 B", "next": "n7" } ] },
    { "id": "n4", "type": "say", "speaker": "角色名", "text": "..." },
    { "id": "n7", "type": "end", "text": "可选收尾旁白" }
  ]
}
规则：
- id 可省略，省略时按数组顺序自动命名为 n1、n2…；start 省略则从第一个节点开始。
- 不带 next 的节点按数组顺序接到下一个节点；choice 的每个 option 必须写 next。
- 节点类型：narration（旁白）、say（角色台词，speaker 必须在 characters 里，否则自动补建）、story（整屏长文）、comment（作者注释，不参与运行）、choice（分支）、end（收尾并结束本章）、block（直通原始 block，用 {"type":"block","block":{"type":"camera","props":{...}}}）。
- speaker 用 characters[].name 里的名字，不要用角色的内部 id。`

/** 把工具返回值包装成宿主认的 content 数组 */
export function text(value) {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
}

/** 按字符数截断，末尾标明原始长度 */
export function clip(value, limit) {
  const raw = typeof value === 'string' ? value : JSON.stringify(value)
  if (raw.length <= limit) return raw
  return `${raw.slice(0, limit)}\n…（已截断，共 ${raw.length} 字符）`
}

/** 多张图用同一个显式文件名时，插在扩展名之前 */
export function withIndex(name, index) {
  const match = /^(.*?)(\.[a-zA-Z0-9]{2,5})$/u.exec(name)
  return match ? `${match[1]}-${index}${match[2]}` : `${name}-${index}`
}
