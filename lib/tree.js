/**
 * 剧情树 → LetsGal chapter fragments。
 *
 * 输出模型与 LetsGal 一致：chapter.fragments = [{ id, name, blocks }]，fragments[0] 为 main。
 * 分支一律用 branch block + jump 到独立 fragment；每条分支路径在终点写 endChapter，
 * 因此不依赖 fragment 之间的隐式顺序执行，语义确定。
 *
 * 剧情树是「树」而不是任意图：合流点会在每条路径上重复展开（内容复制），
 * 代价是体积，收益是永不出现悬空控制流。
 */
import {
  narrationBlock,
  storyParagraphBlock,
  dialogueBlock,
  branchBlock,
  endChapterBlock,
  callFragmentBlock,
  setverBlock,
  commentBlock,
  rawBlock,
  safeName,
  POSITIONS,
  DISTANCES,
  BLOCK_TYPES,
} from './blocks.js'
import { randomUUID } from 'node:crypto'

const DEFAULT_LIMITS = {
  maxBlocks: 20000,
  maxDepth: 64,
  maxFragments: 400,
}

function optionLabel(index) {
  // A、B、C … Z、AA
  let n = index
  let label = ''
  do {
    label = String.fromCharCode(65 + (n % 26)) + label
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return label
}

/** LetsGal 变量操作的枚举，从 Studio 1.11.0 的校验代码还原 */
const VAR_ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/='])
const VAR_BIN_OPS = new Set(['+', '-', '*', '/'])

/**
 * 把剧情树里的 ops 翻译成 LetsGal 的 varOps 结构：
 *   { key, op, aKind:'lit'|'var', aLit, aVar, bKind:'none'|'lit'|'var', bLit, bVar, binOp }
 *
 * 剧情树里这样写：
 *   { key: '林昭好感', op: '+=', value: 2 }                 → 好感 += 2
 *   { key: 'hp', op: '=', var: 'hp', b: 5, binOp: '-' }     → hp = hp - 5
 */
function toVarOps(input, nodeId, optionText, warnings) {
  if (!Array.isArray(input) || input.length === 0) return []
  const out = []
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue
    const key = typeof raw.key === 'string' ? raw.key.trim() : ''
    if (!key) {
      warnings.push(`节点 ${nodeId} 的选项「${optionText}」有一条 ops 缺少 key，已跳过。`)
      continue
    }
    if (raw.op !== undefined && !VAR_ASSIGN_OPS.has(raw.op)) {
      warnings.push(`节点 ${nodeId} 的选项「${optionText}」用了不认识的 op「${raw.op}」，已按 = 处理。`)
    }
    const op = VAR_ASSIGN_OPS.has(raw.op) ? raw.op : '='

    let aKind = 'lit'
    let aLit = ''
    let aVar = ''
    if (typeof raw.var === 'string' && raw.var.trim()) {
      aKind = 'var'
      aVar = raw.var.trim()
    } else if (raw.value !== undefined && raw.value !== null) {
      aLit = String(raw.value)
    }

    let bKind = 'none'
    let bLit = ''
    let bVar = ''
    if (typeof raw.bVar === 'string' && raw.bVar.trim()) {
      bKind = 'var'
      bVar = raw.bVar.trim()
    } else if (raw.b !== undefined && raw.b !== null) {
      bKind = 'lit'
      bLit = String(raw.b)
    }

    out.push({
      key,
      op,
      aKind,
      aLit,
      aVar,
      bKind,
      bLit,
      bVar,
      binOp: VAR_BIN_OPS.has(raw.binOp) ? raw.binOp : '+',
    })
  }
  return out
}

function normalizeNodes(tree) {
  const raw = Array.isArray(tree?.nodes) ? tree.nodes : []
  const nodes = []
  const order = new Map()
  raw.forEach((node, index) => {
    const id = typeof node?.id === 'string' && node.id.trim() ? node.id.trim() : `n${index + 1}`
    if (order.has(id)) return
    order.set(id, nodes.length)
    nodes.push({ ...node, id })
  })
  return { nodes, order }
}

/**
 * 把剧情树编译成 chapter fragments。
 * @returns {{ fragments: Array<{id:string,name:string,blocks:Array}>, warnings: string[], stats: object }}
 */
export function compileTree(tree, { characters, limits = {} } = {}) {
  const lim = { ...DEFAULT_LIMITS, ...limits }
  const warnings = []
  const { nodes, order } = normalizeNodes(tree)

  // 角色表有两个来源：调用方传的（追加章节时要把工程里已有的排在前面，才能沿用原 id）
  // 和剧情树自己声明的。两者合并，同名由后面的去重逻辑只留第一个。
  const declaredCharacters = Array.isArray(tree?.characters) ? tree.characters : []
  const providedCharacters = Array.isArray(characters) ? characters : []
  const charactersInput = providedCharacters.length > 0
    ? [...providedCharacters, ...declaredCharacters]
    : declaredCharacters

  if (nodes.length === 0) {
    return {
      fragments: [{ id: randomUUID(), name: 'main', blocks: [] }],
      warnings: ['剧情树里没有任何节点，生成了空的 main 片段。'],
      stats: { blocks: 0, fragments: 1, nodes: 0 },
    }
  }

  const byId = new Map(nodes.map((node) => [node.id, node]))
  // 角色必须有 id，否则 dialogue.characterId 会写空，Studio 里表现为「角色不存在」。
  // 同名只留第一个：追加章节时要把工程里已有的角色排在前面，才能沿用它原来的 id。
  const seenNames = new Set()
  const characterList = charactersInput
    .map((character) => ({
      expressions: [],
      dialoguePortraitEnabled: false,
      ...character,
      id: character?.id || randomUUID(),
      name: String(character?.name ?? '').trim(),
    }))
    .filter((character) => {
      if (!character.name || seenNames.has(character.name)) return false
      seenNames.add(character.name)
      return true
    })
  const byName = new Map(characterList.map((c) => [c.name, c]))

  const nextOf = (node) => {
    if (typeof node.next === 'string' && node.next.trim()) return node.next.trim()
    const index = order.get(node.id)
    const following = nodes[index + 1]
    return following ? following.id : null
  }

  const fragments = [{ id: randomUUID(), name: 'main', blocks: [] }]
  let blockCount = 0
  let fragmentCount = 1
  let aborted = false
  /**
   * 合流表：目标节点 id → 已经为它生成的片段。
   * 多个选项（甚至不同分支里的选项）指向同一个节点时共享同一个片段，
   * 而不是各复制一份后续内容。
   */
  const fragmentByTarget = new Map()
  /** 这份片段是被合流复用的（名字取第一次），统计时单独计数 */
  let mergedJumps = 0
  /**
   * 节点 → 已经生成它的片段。线性路径走到一个「别处已经展开过」的节点时，
   * 当前片段改用 callFragment 指过去，不再复制内容。这是中途合流。
   */
  const nodeOwner = new Map()
  /** 被 callFragment 指向过的片段 id：这些片段不能以 endChapter 结尾 */
  const calledFragments = new Set()
  let mergedCalls = 0

  const toBlocks = (node) => {
    const text = typeof node.text === 'string' ? node.text : ''
    switch (node.type) {
      case 'say':
      case 'dialogue': {
        const speaker = typeof node.speaker === 'string' ? node.speaker.trim() : ''
        if (!speaker) {
          warnings.push(`节点 ${node.id} 是 say 但没有 speaker，已按旁白处理。`)
          return [narrationBlock(text)]
        }
        const character = byName.get(speaker)
        if (!character) {
          warnings.push(`节点 ${node.id} 的说话人「${speaker}」不在 characters 里，已自动补建。`)
        }
        const resolved = character ?? registerCharacter(speaker)
        const position = node.position && POSITIONS.includes(node.position) ? node.position : undefined
        const distance = node.distance && DISTANCES.includes(node.distance) ? node.distance : undefined
        // expression 只有在角色真的配置过这个名字时才写；否则 Studio 会去找不存在的表情资源
        let expression = typeof node.expression === 'string' && node.expression.trim() ? node.expression.trim() : undefined
        if (expression) {
          const declared = Array.isArray(resolved.expressions) ? resolved.expressions : []
          if (!declared.includes(expression)) {
            warnings.push(`节点 ${node.id} 的表情「${expression}」不在角色「${resolved.name}」的 expressions 里，已省略。`)
            expression = undefined
          }
        }
        return [dialogueBlock({
          characterId: resolved.id,
          characterName: resolved.name,
          expression,
          position,
          distance,
          showCharacter: node.showCharacter !== false,
          keepCharacter: node.keepCharacter !== false,
          keepDialogue: node.keepDialogue !== false,
          text,
        })]
      }
      case 'narration':
      case 'narrate':
        return [narrationBlock(text)]
      case 'story':
      case 'paragraph':
        return [storyParagraphBlock(text)]
      case 'comment':
        return [commentBlock(text)]
      /**
       * 独立变量赋值（Studio 的 setver block）。和 choice 的 varOps 不同，它不依附选项，
       * 可以作为流程中的一个步骤执行。两种写法：
       *   { type:'setvar', key:'好感', op:'+=', value: 2 }
       *   { type:'setvar', key:'hp', op:'=', aVar:'hp', binOp:'-', b: 5 }
       */
      case 'setvar':
      case 'setver': {
        const key = typeof node.key === 'string' ? node.key.trim() : ''
        if (!key) {
          warnings.push(`节点 ${node.id} 是 setvar 但缺 key，已跳过。`)
          return []
        }
        const op = typeof node.op === 'string' && ['=', '+=', '-=', '*=', '/='].includes(node.op) ? node.op : '='
        const aKind = typeof node.aVar === 'string' && node.aVar.trim() ? 'var' : 'lit'
        const hasB = node.b !== undefined || (typeof node.bVar === 'string' && node.bVar.trim() !== '')
        const bKind = !hasB ? 'none' : (typeof node.bVar === 'string' && node.bVar.trim() ? 'var' : 'lit')
        return [setverBlock({
          key,
          op,
          aKind,
          aLit: aKind === 'lit' ? String(node.value ?? node.aLit ?? '') : '',
          aVar: aKind === 'var' ? String(node.aVar).trim() : '',
          bKind,
          bLit: bKind === 'lit' ? String(node.b ?? node.bLit ?? '') : '',
          bVar: bKind === 'var' ? String(node.bVar).trim() : '',
          binOp: typeof node.binOp === 'string' && ['+', '-', '*', '/'].includes(node.binOp) ? node.binOp : '+',
        })]
      }
      case 'block':
      case 'command': {
        const spec = node.block ?? {}
        const type = typeof spec.type === 'string' ? spec.type : ''
        if (!type) {
          warnings.push(`节点 ${node.id} 的 block 缺少 type，已跳过。`)
          return []
        }
        if (!BLOCK_TYPES.includes(type)) {
          warnings.push(`节点 ${node.id} 使用了未登记的 block 类型「${type}」，仍按原样写入。`)
        }
        return [rawBlock(type, spec.props ?? {}, spec.content)]
      }
      default:
        warnings.push(`节点 ${node.id} 的类型「${node.type}」无法识别，已按旁白处理。`)
        return [narrationBlock(text)]
    }
  }

  const registerCharacter = (name) => {
    const created = {
      id: randomUUID(),
      name,
      expressions: [],
      dialoguePortraitEnabled: false,
    }
    characterList.push(created)
    byName.set(name, created)
    return created
  }

  const nextFragmentName = (index, text) => {
    const label = optionLabel(index)
    const body = safeName(text, `选项${index + 1}`).slice(0, 30)
    return `分支${label}_${body}`
  }

  /**
   * 预扫描：被两个以上来源指向的节点就是合流点。
   * 它们必须独立成片段 —— 否则「被 callFragment 调用的片段不能以 endChapter 结尾」
   * 和「jump 目标必须以 endChapter 收束」会直接打架，结果是串场。
   */
  const inDegree = new Map()
  const bump = (nodeId) => {
    if (typeof nodeId !== 'string' || !nodeId) return
    inDegree.set(nodeId, (inDegree.get(nodeId) ?? 0) + 1)
  }
  for (const node of nodes) {
    if (node.type === 'choice' || node.type === 'branch') {
      for (const option of Array.isArray(node.options) ? node.options : []) {
        bump(typeof option?.next === 'string' ? option.next.trim() : '')
      }
      continue
    }
    bump(nextOf(node))
  }
  const joints = new Set(
    [...inDegree].filter(([, count]) => count > 1).map(([nodeId]) => nodeId),
  )

  const emitLinear = (startId, fragment, stack, depth) => {
    if (aborted) return
    if (depth > lim.maxDepth) {
      warnings.push(`分支嵌套超过 ${lim.maxDepth} 层，已截断。`)
      return
    }
    const blocks = fragment.blocks
    let id = startId
    const guard = new Set(stack)
    while (id) {
      if (aborted) return
      if (guard.has(id)) {
        warnings.push(`检测到回环（节点 ${id}），该条路径已在此截断。`)
        return
      }
      const node = byId.get(id)
      if (!node) {
        warnings.push(`节点 ${id} 不存在，路径已在此截断。`)
        return
      }

      // 合流点：第一次到这儿时切出一个独立片段承载它之后的内容，
      // 当前片段改为 callFragment 指过去；之后其它路径也会 call 同一个片段。
      if (joints.has(id) && !nodeOwner.has(id) && blocks.length > 0) {
        if (fragmentCount >= lim.maxFragments) {
          warnings.push(`片段数量超过上限 ${lim.maxFragments}，合流点 ${id} 未拆分。`)
        } else {
          const jointFragment = { id: randomUUID(), name: `合流_${id}`, blocks: [] }
          fragments.push(jointFragment)
          fragmentCount += 1
          nodeOwner.set(id, jointFragment)
          calledFragments.add(jointFragment.id)
          blocks.push(callFragmentBlock(jointFragment.id))
          blockCount += 1
          mergedCalls += 1
          emitLinear(id, jointFragment, guard, depth + 1)
          return
        }
      }

      // 中途合流：这个节点已经被别的片段展开过，改为调用它，不重复写入
      const owner = nodeOwner.get(id)
      if (owner && owner !== fragment && owner.blocks.length > 0) {
        blocks.push(callFragmentBlock(owner.id))
        blockCount += 1
        calledFragments.add(owner.id)
        mergedCalls += 1
        return
      }

      guard.add(id)
      nodeOwner.set(id, fragment)

      if (blockCount >= lim.maxBlocks) {
        aborted = true
        warnings.push(`展开后的 block 超过上限 ${lim.maxBlocks}，后续内容已停止生成。请减少合流或拆章。`)
        return
      }

      if (node.type === 'choice' || node.type === 'branch') {
        const options = Array.isArray(node.options) ? node.options : []
        if (options.length === 0) {
          warnings.push(`节点 ${node.id} 是分支但没有 options，已跳过。`)
          return
        }
        const choices = []
        const pending = []
        options.forEach((option, index) => {
          const text = String(option?.text ?? `选项${index + 1}`)
          const visibleIf = typeof option?.when === 'string' && option.when.trim() ? option.when.trim() : undefined
          const isDefault = option?.default === true ? { isDefault: true } : {}
          const ops = toVarOps(option?.ops, node.id, text, warnings)
          if (ops.length === 0 && Array.isArray(option?.ops) && option.ops.length > 0) {
            warnings.push(`节点 ${node.id} 的选项「${text}」的 ops 全部无效（缺 key 或不是对象），已忽略。`)
          }
          const target = typeof option?.next === 'string' ? option.next.trim() : ''

          // 只改变量、不跳转 → vars 模式（LetsGal 的 jump 选项装不下变量操作）
          if (ops.length > 0 && !target) {
            choices.push({
              mode: 'vars',
              text,
              ...(visibleIf ? { visibleIf } : {}),
              varOps: ops,
              ...isDefault,
            })
            return
          }

          if (!target) {
            choices.push({ mode: 'jump', text, fragmentId: '' })
            warnings.push(`节点 ${node.id} 的选项「${text}」没有 next，选中后不会跳转。`)
            return
          }

          if (ops.length > 0) {
            warnings.push(
              `节点 ${node.id} 的选项「${text}」同时写了 ops 和 next。LetsGal 的 jump 选项不能带变量操作，ops 已被忽略；`
              + '要累积变量就把 next 去掉（变成 vars 选项），要跳转就单独用 jump 选项。',
            )
          }

          if (fragmentCount >= lim.maxFragments) {
            warnings.push(`片段数量超过上限 ${lim.maxFragments}，分支未继续展开。`)
            choices.push({ mode: 'jump', text, fragmentId: '' })
            return
          }

          // 合流：这个目标已经生成过片段，直接指过去，不再复制一份后续内容
          const shared = fragmentByTarget.get(target)
          if (shared) {
            mergedJumps += 1
            // 第二次被指向才说明这是合流点，名字改成合流语义，便于在 Studio 里认出来
            if (!shared.name.startsWith('合流_')) shared.name = `合流_${target}`
            choices.push({
              mode: 'jump',
              text,
              fragmentId: shared.id,
              ...(visibleIf ? { visibleIf } : {}),
              ...isDefault,
            })
            return
          }

          const fragment = {
            id: randomUUID(),
            name: nextFragmentName(index, text),
            blocks: [],
          }
          fragments.push(fragment)
          fragmentCount += 1
          fragmentByTarget.set(target, fragment)
          choices.push({
            mode: 'jump',
            text,
            fragmentId: fragment.id,
            ...(visibleIf ? { visibleIf } : {}),
            ...isDefault,
          })
          pending.push({ fragment, target })
        })
        blocks.push(branchBlock({ title: typeof node.title === 'string' ? node.title : '', choices }))
        blockCount += 1
        for (const item of pending) {
          emitLinear(item.target, item.fragment, guard, depth + 1)
        }
        return
      }

      if (node.type === 'end' || node.type === 'ending') {
        if (typeof node.text === 'string' && node.text.trim()) {
          blocks.push(narrationBlock(node.text))
          blockCount += 1
        }
        blocks.push(endChapterBlock())
        blockCount += 1
        return
      }

      for (const produced of toBlocks(node)) {
        blocks.push(produced)
        blockCount += 1
      }
      id = nextOf(node)
    }
    // 线性路径自然走到尽头：先不写 endChapter，等编译结束后统一收束
    // （被 callFragment 指向的片段不能以 endChapter 结尾，否则回不来）
  }

  const startId = typeof tree?.start === 'string' && tree.start.trim()
    ? tree.start.trim()
    : nodes[0].id
  if (!byId.has(startId)) {
    warnings.push(`start 节点 ${startId} 不存在，已改为从第一个节点开始。`)
  }

  emitLinear(byId.has(startId) ? startId : nodes[0].id, fragments[0], new Set(), 0)

  // 统一收束：被 callFragment 调用的片段不写 endChapter（否则回不到调用点），其余补上
  for (const fragment of fragments) {
    const last = fragment.blocks[fragment.blocks.length - 1]
    if (last && (last.type === 'endChapter' || last.type === 'returnToEntry')) continue
    if (calledFragments.has(fragment.id)) continue
    if (fragment.blocks.length === 0) continue
    fragment.blocks.push(endChapterBlock())
    blockCount += 1
  }

  if (characterList.length === 0) {
    warnings.push('没有任何角色，全部台词将按旁白写入。')
  }

  return {
    fragments,
    characters: characterList,
    warnings,
    stats: {
      nodes: nodes.length,
      fragments: fragments.length,
      blocks: blockCount,
      /** 因合流而共享片段的选项数（省下来的重复片段数） */
      merged: mergedJumps,
      /** 用 callFragment 实现的中途合流次数 */
      mergedCalls: mergedCalls,
    },
  }
}
