/**
 * 用本地 mock 的 OpenAI 兼容端点实测 apiGenerate 的两条返回分支：
 *   b64_json 直出、url 二跳下载。
 *
 *   node test/api-mock.mjs [projectDir]
 *
 * 不连外网、不需要真 key。
 */
import { createServer } from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { rm, readFile } from 'node:fs/promises'
import { apiGenerate } from '../lib/imagegen.js'
import { saveAsset, readManifest } from '../lib/manifest.js'

// 标准 1x1 PNG
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

let mode = 'b64'
const seen = []

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  if (req.method === 'POST' && url.pathname === '/v1/images/generations') {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      seen.push({ path: url.pathname, auth: req.headers.authorization, body: JSON.parse(body || '{}') })
      res.setHeader('content-type', 'application/json')
      if (mode === 'b64') {
        res.end(JSON.stringify({ created: Date.now(), data: [{ b64_json: PNG_1X1.toString('base64') }] }))
      } else {
        res.end(JSON.stringify({ created: Date.now(), data: [{ url: `http://127.0.0.1:${port}/files/out.png` }] }))
      }
    })
    return
  }
  if (req.method === 'GET' && url.pathname === '/files/out.png') {
    res.setHeader('content-type', 'image/png')
    res.end(PNG_1X1)
    return
  }
  res.statusCode = 404
  res.end('not found')
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const base = `http://127.0.0.1:${port}`
const projectDir = process.argv[2] ?? join(tmpdir(), `gal-api-mock-${Date.now()}`)

let failed = 0
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failed += 1
}

console.log('mock endpoint:', base)

// 0) 地址拼接：各种 baseUrl 形态
console.log('\n[0] endpoints 拼接')
const { imagesEndpoint } = await import('../lib/imagegen.js')
check('裸域名补 /v1', imagesEndpoint('https://api.openai.com') === 'https://api.openai.com/v1/images/generations', imagesEndpoint('https://api.openai.com'))
check('已带 /v1 不重复', imagesEndpoint('https://api.openai.com/v1') === 'https://api.openai.com/v1/images/generations', imagesEndpoint('https://api.openai.com/v1'))
check('末尾斜杠被吃掉', imagesEndpoint('https://api.openai.com/v1/') === 'https://api.openai.com/v1/images/generations', imagesEndpoint('https://api.openai.com/v1/'))
check('兼容模式 /compatible-mode/v1', imagesEndpoint('https://dashscope.aliyuncs.com/compatible-mode/v1') === 'https://dashscope.aliyuncs.com/compatible-mode/v1/images/generations', imagesEndpoint('https://dashscope.aliyuncs.com/compatible-mode/v1'))
check('方舟 /api/v3', imagesEndpoint('https://ark.cn-beijing.volces.com/api/v3') === 'https://ark.cn-beijing.volces.com/api/v3/images/generations', imagesEndpoint('https://ark.cn-beijing.volces.com/api/v3'))
check('智谱 /api/paas/v4', imagesEndpoint('https://open.bigmodel.cn/api/paas/v4') === 'https://open.bigmodel.cn/api/paas/v4/images/generations', imagesEndpoint('https://open.bigmodel.cn/api/paas/v4'))
check('空值返回空串', imagesEndpoint('') === '', imagesEndpoint(''))

// 1) b64_json
console.log('\n[1] b64_json 分支')
mode = 'b64'
const images64 = await apiGenerate({
  baseUrl: base,
  apiKey: 'mock-key-123',
  model: 'mock-image-1',
  prompt: 'rainy platform, 1girl',
  size: '512x768',
})
check('返回 1 张', images64.length === 1, String(images64.length))
check('是 PNG 头', images64[0].buffer.subarray(0, 4).toString('hex') === '89504e47', images64[0].buffer.subarray(0, 8).toString('hex'))
const request = seen.at(-1)
check('请求打到 /v1/images/generations', request.path === '/v1/images/generations', request.path)
check('带了 Bearer 头', request.auth === 'Bearer mock-key-123', String(request.auth))
check('请求体含 model/prompt/size', request.body.model === 'mock-image-1' && request.body.prompt.includes('rainy') && request.body.size === '512x768', JSON.stringify(request.body))
check('请求了 b64_json', request.body.response_format === 'b64_json', String(request.body.response_format))

// 2) url 分支
console.log('\n[2] url 二跳下载分支')
mode = 'url'
const imagesUrl = await apiGenerate({ baseUrl: base, apiKey: 'mock-key-123', model: 'mock-image-1', prompt: 'x', size: '512x512' })
check('返回 1 张', imagesUrl.length === 1, String(imagesUrl.length))
check('下载到的也是 PNG', imagesUrl[0].buffer.subarray(0, 4).toString('hex') === '89504e47', imagesUrl[0].buffer.subarray(0, 8).toString('hex'))
check('文件名带扩展名', /\.png$/u.test(imagesUrl[0].filename), imagesUrl[0].filename)

// 3) 落盘 + 清单
console.log('\n[3] 落盘与清单登记')
const saved = await saveAsset(projectDir, { kind: 'background', name: 'api-mock', buffer: images64[0].buffer })
check('落进 backgrounds/', saved.relativePath === 'backgrounds/api-mock.png', saved.relativePath)
const manifest = await readManifest(projectDir)
check('清单收录', Boolean(manifest.entries[saved.hash]), JSON.stringify(Object.keys(manifest.entries)))
const onDisk = await readFile(saved.fullPath)
check('磁盘内容与 hash 一致', onDisk.length === saved.size, `${onDisk.length} vs ${saved.size}`)

// 4) 错误分支
console.log('\n[4] 服务端报错时')
server.removeAllListeners('request')
server.on('request', (req, res) => {
  res.statusCode = 401
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify({ error: { message: 'invalid api key' } }))
})
let errMessage = ''
try {
  await apiGenerate({ baseUrl: base, apiKey: 'wrong', model: 'm', prompt: 'x', size: '1x1' })
} catch (error) {
  errMessage = error.message
}
check('抛出可读错误并带状态码', errMessage.includes('401') && errMessage.includes('invalid api key'), errMessage)

server.close()
if (!process.argv[2]) await rm(projectDir, { recursive: true, force: true })
console.log(`\n${failed === 0 ? '全部通过' : `${failed} 项失败`}`)
process.exit(failed === 0 ? 0 : 1)
