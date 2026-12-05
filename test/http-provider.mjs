/**
 * 通用 HTTP 生图执行器：用本地 mock server 验证请求形状与取图逻辑。
 * 不依赖任何真实 API。
 *
 *   node test/http-provider.mjs
 */
import { createServer } from 'node:http'
import { httpGenerate, httpPollGenerate } from '../lib/httpprovider.js'

let failed = 0
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failed += 1
}

// 真实的 1×1 PNG，base64 足够长，不会被 resolveImageSource 的短串保护挡掉
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100ffff03000006000557bfabd40000000049454e44ae426082', 'hex')
const seen = { requests: [] }

const server = createServer((req, res) => {
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8')
    seen.requests.push({ url: req.url, method: req.method, headers: req.headers, body })

    if (req.url === '/json-b64') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }))
      return
    }
    if (req.url === '/json-url') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ artifacts: [{ url: `http://127.0.0.1:${port}/image.png` }] }))
      return
    }
    if (req.url === '/image.png') {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(PNG)
      return
    }
    if (req.url === '/binary') {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(PNG)
      return
    }
    // poll 模式：提交 → 轮询 → 取图
    if (req.url === '/prompt') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ prompt_id: 'task-1', number: 1 }))
      return
    }
    if (req.url.startsWith('/history/')) {
      seen.polls = (seen.polls ?? 0) + 1
      if (seen.polls < 3) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{}')
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        'task-1': {
          status: { completed: true },
          outputs: {
            9: { images: [{ filename: 'a.png', subfolder: '', type: 'output' }] },
            12: { images: [{ filename: 'b.png', subfolder: '', type: 'output' }] },
          },
        },
      }))
      return
    }
    if (req.url.startsWith('/view')) {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(PNG)
      return
    }
    if (req.url === '/empty') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
      return
    }
    // 轮询路径「还没好」：404 属于可重试
    if (req.url === '/prompt-flaky') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ prompt_id: 'task-3' }))
      return
    }
    if (req.url.startsWith('/history-flaky/')) {
      seen.flaky = (seen.flaky ?? 0) + 1
      if (seen.flaky < 3) {
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end('{"error":"not ready"}')
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        'task-3': { outputs: { 9: { images: [{ filename: 'c.png', subfolder: '', type: 'output' }] } } },
      }))
      return
    }
    // 轮询路径填错/没权限：403 不该被当成「还在跑」
    if (req.url === '/prompt-dead') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ prompt_id: 'task-4' }))
      return
    }
    if (req.url.startsWith('/history-dead/')) {
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end('{"error":"forbidden"}')
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'nope' }))
  })
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const base = `http://127.0.0.1:${port}`

console.log('[1] JSON + b64_json')
const r1 = await httpGenerate({
  baseUrl: base,
  prompt: '一只猫',
  apiKey: 'sk-test',
  model: 'm1',
  count: 1,
  width: 512,
  height: 768,
  path: '/json-b64',
  headers: '{"Authorization":"Bearer {{key}}","X-Model":"{{model}}"}',
  body: '{"prompt":"{{prompt}}","size":"{{size}}","n":"{{n}}"}',
  pick: 'data[0].b64_json',
})
check('返回一张图', r1.length === 1, String(r1.length))
check('字节与 mock 一致', r1[0].buffer.equals(PNG), r1[0].buffer.length + 'B')
const req1 = seen.requests.at(-1)
check('路径正确', req1.url === '/json-b64', req1.url)
check('header 模板生效', req1.headers.authorization === 'Bearer sk-test' && req1.headers['x-model'] === 'm1', JSON.stringify(req1.headers))
const body1 = JSON.parse(req1.body)
check('body 模板渲染（size 由 width×height 推出）', body1.prompt === '一只猫' && body1.size === '512x768' && String(body1.n) === '1', req1.body)

console.log('\n[2] JSON + url（需要二次下载）')
const r2 = await httpGenerate({
  baseUrl: base,
  prompt: 'x',
  count: 1,
  path: '/json-url',
  body: '{"prompt":"{{prompt}}"}',
  pick: 'artifacts[0].url',
})
check('跟着 url 下载到图', r2.length === 1 && r2[0].buffer.equals(PNG), r2.length + ' 张')
check('文件名带 png 扩展', /\.png$/u.test(r2[0].filename), r2[0].filename)

console.log('\n[3] binary 响应')
const r3 = await httpGenerate({
  baseUrl: base,
  prompt: 'x',
  count: 1,
  path: '/binary',
  responseType: 'binary',
})
check('二进制直接当图', r3.length === 1 && r3[0].buffer.equals(PNG), r3[0].buffer.length + 'B')

console.log('\n[4] 没用 header 模板时回落到 Bearer')
seen.requests.length = 0
await httpGenerate({
  baseUrl: base,
  prompt: 'x',
  apiKey: 'sk-fallback',
  count: 1,
  path: '/json-b64',
  pick: 'data[0].b64_json',
})
check('自动加 Authorization', seen.requests.at(-1).headers.authorization === 'Bearer sk-fallback', JSON.stringify(seen.requests.at(-1).headers))

console.log('\n[5] 取不到图时给出可操作报错')
let threw = null
try {
  await httpGenerate({ baseUrl: base, prompt: 'x', count: 1, path: '/empty', pick: 'data[0].b64_json' })
} catch (error) {
  threw = error.message
}
check('抛错', typeof threw === 'string', String(threw))
check('报错里带 pick 与实际字段', /pick/u.test(threw ?? '') && /ok/u.test(threw ?? ''), String(threw).slice(0, 80))

console.log('\n[6] 缺基址时报错')
let threw2 = null
try {
  await httpGenerate({ baseUrl: '', prompt: 'x', path: '/json-b64' })
} catch (error) {
  threw2 = error.message
}
check('缺基址抛错', typeof threw2 === 'string' && /基址/u.test(threw2), String(threw2).slice(0, 60))

console.log('\n[7] poll 模式（提交 + 轮询，ComfyUI 这类）')
const r7 = await httpPollGenerate({
  baseUrl: base,
  prompt: '猫',
  count: 2,
  method: 'POST',
  path: '/prompt',
  body: '{"prompt":{"3":{"class_type":"KSampler","inputs":{"text":"{{prompt}}"}}}}',
  responsePick: 'prompt_id',
  pollPath: '/history/{{id}}',
  pollInterval: 50,
  imagePick: '{{id}}.outputs.*.images[0]',
  imagePath: '/view?filename={{filename}}&subfolder={{subfolder}}&type={{type}}',
  timeoutMs: 10000,
})
check('轮询到结果后取到 2 张', r7.length === 2, String(r7.length))
check('图片字节正确', r7.every((item) => item.buffer.equals(PNG)), '')
check('确实发生了多轮轮询', (seen.polls ?? 0) >= 3, String(seen.polls))
const submitReq = seen.requests.find((r) => r.url === '/prompt')
check('提交请求体渲染了模板', submitReq && submitReq.body.includes('猫'), submitReq?.body?.slice(0, 60))

console.log('\n[8] poll：404 可重试，但连续失败要有上限')
const r8 = await httpPollGenerate({
  baseUrl: base,
  prompt: '猫',
  count: 1,
  method: 'POST',
  path: '/prompt-flaky',
  body: '{"prompt":"{{prompt}}"}',
  responsePick: 'prompt_id',
  pollPath: '/history-flaky/{{id}}',
  pollInterval: 20,
  imagePick: '{{id}}.outputs.*.images[0]',
  imagePath: '/view?filename={{filename}}&subfolder={{subfolder}}&type={{type}}',
  timeoutMs: 10000,
})
check('404 之后仍能等到结果', r8.length === 1 && r8[0].buffer.equals(PNG), String(r8.length))
check('确实经历了 2 次 404', seen.flaky === 3, String(seen.flaky))

console.log('\n[9] poll：4xx（非「还没好」）立即判错，不耗到超时')
let threwPoll = null
const pollStart = Date.now()
try {
  await httpPollGenerate({
    baseUrl: base,
    prompt: '猫',
    count: 1,
    method: 'POST',
    path: '/prompt-dead',
    body: '{"prompt":"{{prompt}}"}',
    responsePick: 'prompt_id',
    pollPath: '/history-dead/{{id}}',
    pollInterval: 20,
    imagePick: '{{id}}.outputs.*.images[0]',
    imagePath: '/view?filename={{filename}}',
    timeoutMs: 30000,
  })
} catch (error) {
  threwPoll = error.message
}
const pollElapsed = Date.now() - pollStart
check('403 抛错', typeof threwPoll === 'string', String(threwPoll).slice(0, 60))
check('报错指出轮询路径与状态码', /403/u.test(threwPoll ?? '') && /imageHttpPollPath|轮询路径/u.test(threwPoll ?? ''), String(threwPoll).slice(0, 120))
check('没有空转到 timeout（<5s）', pollElapsed < 5000, `${pollElapsed}ms`)

server.close()
console.log(`\n${failed === 0 ? '全部通过' : `${failed} 项失败`}`)
process.exit(failed === 0 ? 0 : 1)