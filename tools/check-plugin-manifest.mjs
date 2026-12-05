/**
 * 插件清单自检：确认 dsh.client 有 ./client 导出、bundle patch 与入口文件都存在。
 *
 * 声明了 dsh.client 却不导出 ./client 会让 DSH 整体启动失败（不是单插件失灵），
 * 所以装之前先跑这个。
 *
 * 用法: node tools/check-plugin-manifest.mjs <插件目录>
 */
#!/usr/bin/env node
// DSH 插件清单自检：在安装/启用前抓出会导致宿主启动失败的清单缺陷。
// 用法: node check-plugin-manifest.mjs <插件目录>
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const dir = resolve(process.argv[2] ?? '.');
const manifestPath = join(dir, 'package.json');
if (!existsSync(manifestPath)) {
  console.error(`NO_MANIFEST: ${manifestPath}`);
  process.exit(2);
}

const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
const problems = [];
const notes = [];

const dsh = m.dsh ?? {};
const exportsField = m.exports;
const exportKeys =
  exportsField && typeof exportsField === 'object' ? Object.keys(exportsField) : [];

// 1) dsh.client 必须伴随 "./client" 导出（否则 client-modules 启动即 fatal）
if (dsh.client && !exportKeys.includes('./client')) {
  problems.push(
    `CLIENT_EXPORT_MISSING: package.json 声明了 dsh.client，但 exports 里没有 "./client"；` +
      `启动会报 "declares dsh.client but exports no \\"./client\\" bundle" 并整体失败`,
  );
}

// 2) 声明了 "./client" 就必须真的存在该文件
if (exportKeys.includes('./client')) {
  const target = exportsField['./client'];
  const rel =
    typeof target === 'string'
      ? target
      : target?.default ?? target?.import ?? target?.require ?? null;
  if (!rel) {
    problems.push('CLIENT_EXPORT_UNRESOLVED: exports["./client"] 不是可解析的字符串/条件对象');
  } else if (!existsSync(join(dir, rel))) {
    problems.push(`CLIENT_FILE_MISSING: exports["./client"] 指向 ${rel}，但文件不存在`);
  } else {
    notes.push(`client entry -> ${rel} (exists)`);
  }
  if (!dsh.client) {
    problems.push('CLIENT_DECL_MISSING: 导出了 "./client" 却没有 dsh.client 声明（平台/注入信息缺失）');
  }
}

// 3) dsh.bundle.patch 指向的补丁文件必须存在
if (dsh.bundle) {
  const patch = dsh.bundle.patch ?? './cordis.patch.yml';
  if (!existsSync(join(dir, patch))) {
    problems.push(`BUNDLE_PATCH_MISSING: dsh.bundle.patch -> ${patch} 不存在`);
  } else {
    notes.push(`bundle patch -> ${patch} (exists)`);
  }
}

// 4) 入口可解析：main 或 exports["."]
const dotExport = exportsField?.['.'];
const dotEntry =
  typeof dotExport === 'string'
    ? dotExport
    : dotExport?.default ?? dotExport?.import ?? dotExport?.require ?? null;
const mainEntry = typeof m.main === 'string' ? m.main : dotEntry;
if (!mainEntry) {
  problems.push('MAIN_MISSING: 既没有 main，也没有 exports["."]，宿主无法解析插件入口');
} else if (!existsSync(join(dir, mainEntry))) {
  problems.push(`MAIN_FILE_MISSING: 入口 -> ${mainEntry} 不存在`);
} else {
  notes.push(`entry -> ${mainEntry} (exists)`);
}

// 5) ESM/type 提示
if (m.type !== 'module' && exportKeys.length) {
  notes.push('提示: exports 存在但 type 不是 module，确认运行时加载方式');
}

console.log(`plugin: ${m.name ?? '(unnamed)'} @ ${m.version ?? '(no version)'}`);
console.log(`dir: ${dir}`);
for (const n of notes) console.log(`  ok   ${n}`);
if (problems.length) {
  for (const p of problems) console.log(`  FAIL ${p}`);
  console.log(`\nverdict: ${problems.length} 个问题，先修再装`);
  process.exit(1);
}
console.log('\nverdict: 清单通过');
