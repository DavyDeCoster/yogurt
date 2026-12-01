const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const { basename, dirname, join } = require('node:path')

const STOCK_UUID = '4c4c447a55553144a1216e56c3462d63' // Electron 44.9.1 arm64
const DNS_NAMESPACE = Buffer.from('6ba7b8109dad11d180b400c04fd430c8', 'hex')

/** Locate one LC_UUID per 64-bit little-endian slice, validating every command before any write. */
function uuidCommands(binary) {
  assert(binary.length >= 8, 'Truncated Mach-O header')
  const magic = binary.readUInt32BE(0)
  const slices = []
  if (magic === 0xcafebabe || magic === 0xcafebabf) {
    const wide = magic === 0xcafebabf
    const count = binary.readUInt32BE(4)
    const stride = wide ? 32 : 20
    const tableEnd = 8 + count * stride
    assert(count > 0 && tableEnd <= binary.length, 'Invalid fat architecture table')
    for (let i = 0; i < count; i++) {
      const p = 8 + i * stride
      const offset = wide ? Number(binary.readBigUInt64BE(p + 8)) : binary.readUInt32BE(p + 8)
      const size = wide ? Number(binary.readBigUInt64BE(p + 16)) : binary.readUInt32BE(p + 12)
      assert(Number.isSafeInteger(offset) && Number.isSafeInteger(size) && offset >= tableEnd && size >= 32 && offset + size <= binary.length, 'Invalid fat slice bounds')
      assert(slices.every(s => offset + size <= s.offset || offset >= s.offset + s.size), 'Overlapping fat slices')
      slices.push({ offset, size, cpu: binary.readUInt32BE(p), subtype: binary.readUInt32BE(p + 4) })
    }
  } else {
    slices.push({ offset: 0, size: binary.length })
  }
  return slices.map(slice => {
    const b = binary.subarray(slice.offset, slice.offset + slice.size)
    assert(b.length >= 32 && b.readUInt32LE(0) === 0xfeedfacf, 'Expected a 64-bit little-endian Mach-O slice')
    const cpu = b.readUInt32LE(4), subtype = b.readUInt32LE(8)
    assert(slice.cpu === undefined || (cpu === slice.cpu && subtype === slice.subtype), 'Fat architecture does not match its slice')
    const count = b.readUInt32LE(16), size = b.readUInt32LE(20)
    const end = 32 + size
    assert(end <= b.length && count <= size / 8, 'Invalid Mach-O load command table')
    let p = 32, uuidOffset
    for (let i = 0; i < count; i++) {
      assert(p + 8 <= end, 'Truncated Mach-O load command')
      const command = b.readUInt32LE(p), length = b.readUInt32LE(p + 4)
      assert(length >= 8 && length % 8 === 0 && p + length <= end, 'Invalid Mach-O load command size')
      if (command === 0x1b) {
        assert(length === 24 && uuidOffset === undefined, 'Invalid or duplicate LC_UUID')
        uuidOffset = slice.offset + p + 8
      }
      p += length
    }
    assert(p === end && uuidOffset !== undefined, 'Missing LC_UUID or inconsistent load command table')
    return { offset: uuidOffset, cpu, subtype }
  })
}

/** UUID v5, distinct per app and architecture; updates keep the same Local Network identity. */
function buildUuid(bundleId, cpu, subtype) {
  assert(typeof bundleId === 'string' && bundleId.length > 0, 'Missing bundle identity')
  const uuid = createHash('sha1').update(DNS_NAMESPACE).update(JSON.stringify([bundleId, cpu, subtype])).digest().subarray(0, 16)
  uuid[6] = (uuid[6] & 0x0f) | 0x50
  uuid[8] = (uuid[8] & 0x3f) | 0x80
  return uuid
}

function rewriteUuids(binary, bundleId) {
  const commands = uuidCommands(binary)
  const result = Buffer.from(binary)
  for (const c of commands) buildUuid(bundleId, c.cpu, c.subtype).copy(result, c.offset)
  return result
}

function checkUuids(binary, bundleId, stockUuids) {
  const uuids = uuidCommands(binary).map(c => {
    const uuid = binary.subarray(c.offset, c.offset + 16).toString('hex')
    assert(uuid !== STOCK_UUID && !stockUuids.has(uuid), 'Main executable still has a stock Electron UUID')
    assert(uuid === buildUuid(bundleId, c.cpu, c.subtype).toString('hex'), 'Main executable UUID does not match this app and architecture')
    return uuid
  })
  assert(new Set(uuids).size === uuids.length, 'Architectures must have different UUIDs')
  return uuids
}

function appFiles(app) {
  const info = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', join(app, 'Contents/Info.plist')], { encoding: 'utf8' }))
  const name = info.CFBundleExecutable
  assert(typeof name === 'string' && name.length > 0 && name !== '.' && name !== '..' && basename(name) === name, 'Invalid bundle executable name')
  return { main: join(app, 'Contents/MacOS', name), id: info.CFBundleIdentifier }
}

function stockUuids(app) {
  const files = [
    join(dirname(require.resolve('electron/package.json')), 'dist/Electron.app/Contents/MacOS/Electron'),
    join(app, 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework'),
  ]
  return new Set(files.filter(existsSync).flatMap(file => {
    const binary = readFileSync(file)
    return uuidCommands(binary).map(c => binary.subarray(c.offset, c.offset + 16).toString('hex'))
  }))
}

function rewriteApp(app) {
  const { main, id } = appFiles(app)
  const binary = rewriteUuids(readFileSync(main), id)
  checkUuids(binary, id, stockUuids(app))
  // afterPack runs before fuse changes and signing; changing LC_UUID invalidates an existing signature.
  writeFileSync(main, binary)
}

function checkApp(app) {
  const { main, id } = appFiles(app)
  return checkUuids(readFileSync(main), id, stockUuids(app))
}

module.exports = { uuidCommands, buildUuid, rewriteUuids, checkUuids, rewriteApp, checkApp }
if (require.main === module) {
  assert(process.argv.length === 3, 'Usage: node scripts/mac-uuid.cjs path/to/Yogurt.app')
  console.log('Main executable UUIDs checked:', checkApp(process.argv[2]).join(', '))
}
