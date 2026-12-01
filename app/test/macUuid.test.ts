import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { uuidCommands, buildUuid, rewriteUuids, checkUuids, checkApp } = require('../scripts/mac-uuid.cjs')
const afterPack = require('../scripts/after-pack.cjs')

const id = 'so.yogurt.app'
const stock = Buffer.from('4c4c447a55553144a1216e56c3462d63', 'hex')
const arm64 = 0x0100000c, x64 = 0x01000007

function thin(cpu = arm64) {
  const b = Buffer.alloc(128, 0xaa)
  b.fill(0, 0, 72)
  b.writeUInt32LE(0xfeedfacf, 0)
  b.writeUInt32LE(cpu, 4)
  b.writeUInt32LE(2, 12)
  b.writeUInt32LE(2, 16)
  b.writeUInt32LE(40, 20)
  b.writeUInt32LE(0x2a, 32) // LC_SOURCE_VERSION, left untouched
  b.writeUInt32LE(16, 36)
  b.writeUInt32LE(0x1b, 48)
  b.writeUInt32LE(24, 52)
  stock.copy(b, 56)
  return b
}

function fat(wide = false) {
  const b = Buffer.alloc(640)
  b.writeUInt32BE(wide ? 0xcafebabf : 0xcafebabe, 0)
  b.writeUInt32BE(2, 4)
  for (const [i, cpu] of [x64, arm64].entries()) {
    const p = 8 + i * (wide ? 32 : 20), offset = 256 + i * 256
    b.writeUInt32BE(cpu, p)
    if (wide) {
      b.writeBigUInt64BE(BigInt(offset), p + 8)
      b.writeBigUInt64BE(128n, p + 16)
      b.writeUInt32BE(8, p + 24)
    } else {
      b.writeUInt32BE(offset, p + 8)
      b.writeUInt32BE(128, p + 12)
      b.writeUInt32BE(8, p + 16)
    }
    thin(cpu).copy(b, offset)
  }
  return b
}

it.each(['thin arm64', 'fat', 'fat64'])('rewrites only LC_UUID bytes in a %s fixture, deterministically', kind => {
  const original = kind === 'thin arm64' ? thin() : fat(kind === 'fat64')
  const before = Buffer.from(original)
  const rewritten = rewriteUuids(original, id)
  const commands = uuidCommands(original)
  const uuids = checkUuids(rewritten, id, new Set([stock.toString('hex')]))
  expect(new Set(uuids).size).toBe(commands.length)
  expect(original).toEqual(before)
  expect(rewriteUuids(original, id)).toEqual(rewritten)
  expect(rewriteUuids(rewritten, id)).toEqual(rewritten)
  expect(rewriteUuids(original, 'so.yogurt.test')).not.toEqual(rewritten)
  for (const { offset } of commands) {
    expect(rewritten[offset + 6] >>> 4).toBe(5)
    expect(rewritten[offset + 8] & 0xc0).toBe(0x80)
    original.copy(rewritten, offset, offset, offset + 16)
  }
  expect(rewritten).toEqual(original)
})

it('uses an independently calculated UUID v5 for the app and architecture', () => {
  // Python uuid.uuid5(uuid.NAMESPACE_DNS, '["so.yogurt.app",16777228,0]')
  expect(buildUuid(id, arm64, 0)).not.toEqual(buildUuid(id, x64, 0))
  expect(buildUuid(id, arm64, 0)).not.toEqual(buildUuid(id, arm64, 1))
  expect(buildUuid(id, arm64, 0).toString('hex')).toBe('0d85195c34515340a0bf891a38e63e06')
})

it('rejects stock, framework, wrong-app and duplicated architecture UUIDs', () => {
  expect(() => checkUuids(thin(), id, new Set())).toThrow(/stock/)
  const own = rewriteUuids(thin(), id)
  const uuid = own.subarray(56, 72).toString('hex')
  expect(() => checkUuids(own, id, new Set([uuid]))).toThrow(/stock/)
  expect(() => checkUuids(own, 'so.yogurt.test', new Set())).toThrow(/does not match/)
  const repeated = fat()
  repeated.writeUInt32BE(arm64, 8)
  repeated.writeUInt32LE(arm64, 256 + 4)
  expect(() => checkUuids(rewriteUuids(repeated, id), id, new Set())).toThrow(/different UUIDs/)
})

it.each([
  ['truncated header', () => Buffer.alloc(4)],
  ['unknown format', () => Buffer.alloc(128)],
  ['missing UUID', () => { const b = thin(); b.writeUInt32LE(0x2a, 48); return b }],
  ['short UUID', () => { const b = thin(); b.writeUInt32LE(16, 52); return b }],
  ['duplicate UUID', () => { const b = thin(); b.writeUInt32LE(48, 20); b.writeUInt32LE(0x1b, 32); b.writeUInt32LE(24, 36); b.writeUInt32LE(0x1b, 56); b.writeUInt32LE(24, 60); return b }],
  ['zero command size', () => { const b = thin(); b.writeUInt32LE(0, 36); return b }],
  ['command outside table', () => { const b = thin(); b.writeUInt32LE(128, 36); return b }],
  ['table outside slice', () => { const b = thin(); b.writeUInt32LE(256, 20); return b }],
  ['too many commands', () => { const b = thin(); b.writeUInt32LE(99, 16); return b }],
  ['fat table truncated', () => { const b = fat(); b.writeUInt32BE(100, 4); return b }],
  ['overlapping slices', () => { const b = fat(); b.writeUInt32BE(256, 36); return b }],
  ['slice outside file', () => { const b = fat(); b.writeUInt32BE(1024, 16); return b }],
  ['architecture mismatch', () => { const b = fat(); b.writeUInt32BE(arm64, 8); return b }],
  ['unsafe fat64 offset', () => { const b = fat(true); b.writeBigUInt64BE(1n << 63n, 16); return b }],
] as const)('rejects %s before mutating the input', (_name, make) => {
  const b = make(), before = Buffer.from(b)
  expect(() => rewriteUuids(b, id)).toThrow()
  expect(b).toEqual(before)
})

const dirs: string[] = []
function temp() { const dir = mkdtempSync(join(tmpdir(), 'yogurt-uuid-')); dirs.push(dir); return dir }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

it.skipIf(process.platform !== 'darwin')('checks and rewrites a bundle without the optional Electron download', () => {
  const dir = temp(), app = join(dir, 'Test App.app'), main = join(app, 'Contents/MacOS/Test App')
  const framework = join(app, 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework')
  const electronPackage = join(dir, 'node_modules/electron/package.json')
  for (const file of [main, framework, electronPackage]) mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(electronPackage, '{}') // Package installed, postinstall download absent.
  const script = join(dir, 'mac-uuid.cjs')
  writeFileSync(script, readFileSync(join(__dirname, '../scripts/mac-uuid.cjs')))
  const isolated = require(script)
  writeFileSync(join(app, 'Contents/Info.plist'), `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleExecutable</key><string>Test App</string></dict></plist>`)
  const frameworkBinary = thin()
  frameworkBinary.fill(0xbb, 56, 72)
  writeFileSync(framework, frameworkBinary)
  writeFileSync(main, thin())
  expect(() => isolated.checkApp(app)).toThrow(/stock Electron UUID/)
  isolated.rewriteApp(app)
  const expected = rewriteUuids(thin(), id)
  expect(readFileSync(main)).toEqual(expected)
  expect(isolated.checkApp(app)).toEqual([expected.subarray(56, 72).toString('hex')])
  writeFileSync(framework, expected)
  expect(() => isolated.checkApp(app)).toThrow(/stock Electron UUID/)
})

it.skipIf(process.platform !== 'darwin')('keeps the same UUID across app versions while preserving helpers and mode', async () => {
  const dir = temp(), app = join(dir, 'Test App.app'), main = join(app, 'Contents/MacOS/Test App')
  const framework = join(app, 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework')
  const helper = join(app, 'Contents/Frameworks/Test App Helper.app/Contents/MacOS/Test App Helper')
  for (const file of [main, framework, helper]) { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, thin(), { mode: 0o755 }) }
  const expected = rewriteUuids(thin(), id)
  for (const version of ['0.3.95', '0.3.96']) {
    writeFileSync(join(app, 'Contents/Info.plist'), `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleShortVersionString</key><string>${version}</string><key>CFBundleExecutable</key><string>Test App</string></dict></plist>`)
    writeFileSync(main, thin())
    expect(() => checkApp(app)).toThrow(/stock/)
    await afterPack({ electronPlatformName: 'darwin', appOutDir: dir, packager: { appInfo: { productFilename: 'Test App' } } })
    expect(readFileSync(main)).toEqual(expected)
    expect(checkApp(app)).toEqual([expected.subarray(56, 72).toString('hex')])
  }
  expect(readFileSync(helper)).toEqual(thin())
  expect(readFileSync(framework)).toEqual(thin())
  expect(statSync(main).mode & 0o777).toBe(0o755)
  const script = join(__dirname, '../scripts/mac-uuid.cjs')
  expect(execFileSync(process.execPath, [script, app], { encoding: 'utf8' })).toContain('Main executable UUIDs checked')
  writeFileSync(main, thin())
  expect(() => execFileSync(process.execPath, [script, app], { stdio: 'pipe' })).toThrow()
})

it('keeps the Linux launcher hook and leaves Windows alone', async () => {
  const dir = temp(), packager = { executableName: 'yogurt', addElectronFuses: undefined }
  writeFileSync(join(dir, 'yogurt'), 'original binary')
  await afterPack({ electronPlatformName: 'linux', appOutDir: dir, packager })
  expect(readFileSync(join(dir, 'yogurt-bin'), 'utf8')).toBe('original binary')
  expect(readFileSync(join(dir, 'yogurt'), 'utf8')).toContain('--ozone-platform=x11')
  expect(typeof packager.addElectronFuses).toBe('function')
  await afterPack({ electronPlatformName: 'win32' })
})

it('checks packaged UUIDs in both local and CI release paths', () => {
  expect(readFileSync(join(__dirname, '../scripts/release-mac.sh'), 'utf8')).toContain('node scripts/mac-uuid.cjs "$APP"')
  expect(readFileSync(join(__dirname, '../../.github/workflows/release.yml'), 'utf8')).toContain('node app/scripts/mac-uuid.cjs app/dist/mac-arm64/Yogurt.app')
})
