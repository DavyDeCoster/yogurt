import { EventEmitter } from 'node:events'
import dgram from 'node:dgram'
import { networkInterfaces } from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bonjourAdvertiser, type Advertiser } from '../src/main/companion/advertise'

vi.mock('node:os', () => ({ networkInterfaces: vi.fn() }))

class Socket extends EventEmitter {
  error: NodeJS.ErrnoException | null = null
  sent = 0
  close = vi.fn((cb?: () => void) => cb?.())
  bind(_port: number, _address: unknown, cb: () => void) { setTimeout(() => { this.emit('listening'); cb() }, 0) }
  address() { return { port: 5353 } }
  addMembership() {}
  dropMembership() {}
  setMulticastTTL() {}
  setMulticastLoopback() {}
  setMulticastInterface() {}
  send(_buffer: Buffer, _offset: number, _length: number, _port: number, _address: string, cb: (error: NodeJS.ErrnoException | null) => void) {
    this.sent++
    const error = this.error
    setTimeout(() => cb(error), 0)
  }
}

let socket: Socket
let adv: Advertiser
const advert = { name: 'Yogurt test', port: 50500, txt: { pairing: '1' } }
beforeEach(() => {
  vi.useFakeTimers()
  socket = new Socket()
  vi.spyOn(dgram, 'createSocket').mockReturnValue(socket as unknown as ReturnType<typeof dgram.createSocket>)
  vi.mocked(networkInterfaces).mockReturnValue({ en0: [{ family: 'IPv4', internal: false, address: '192.0.2.2', netmask: '255.255.255.0', cidr: '192.0.2.2/24', mac: '00:00:00:00:00:00' }] })
  adv = bonjourAdvertiser(vi.fn())
  adv.onFailure = vi.fn()
  adv.onRecovery = vi.fn()
})
afterEach(async () => {
  const stopped = adv.destroy?.()
  await vi.advanceTimersByTimeAsync(10)
  await stopped
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it.each(['EHOSTUNREACH', 'EPERM', 'EACCES'])('reports a refused multicast send once for %s, even though Bonjour ignores it', async (code) => {
  socket.error = Object.assign(new Error('send failed'), { code })
  adv.publish(advert)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(socket.sent).toBeGreaterThan(3)
  expect(adv.onFailure).toHaveBeenCalledTimes(1)
})

it('does not report failure on a healthy network without any phone or incoming packets', async () => {
  adv.publish(advert)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(socket.sent).toBeGreaterThan(3)
  expect(adv.onFailure).not.toHaveBeenCalled()
  expect(adv.onRecovery).toHaveBeenCalledTimes(1)
})

it('retries a refused announcement and recovers without restarting pairing', async () => {
  socket.error = Object.assign(new Error('No route to host'), { code: 'EHOSTUNREACH' })
  adv.publish(advert)
  await vi.advanceTimersByTimeAsync(2000)
  expect(adv.onFailure).toHaveBeenCalledTimes(1)
  expect(adv.onRecovery).not.toHaveBeenCalled()
  socket.error = null
  await vi.advanceTimersByTimeAsync(1100)
  expect(adv.onRecovery).toHaveBeenCalledTimes(1)
  // Losing permission after an earlier successful announcement must be observable too.
  socket.error = Object.assign(new Error('Operation not permitted'), { code: 'EPERM' })
  await vi.advanceTimersByTimeAsync(4000)
  expect(adv.onFailure).toHaveBeenCalledTimes(2)
  socket.error = null
  await vi.advanceTimersByTimeAsync(1100)
  expect(adv.onRecovery).toHaveBeenCalledTimes(2)
})

it.each(['ENETDOWN', 'ENETUNREACH', 'ENOBUFS', 'EINVAL'])('does not call a %s failure a permission block', async (code) => {
  socket.error = Object.assign(new Error('network changed'), { code })
  adv.publish(advert)
  await vi.advanceTimersByTimeAsync(2000)
  expect(adv.onFailure).not.toHaveBeenCalled()
})

it('does not call a missing route a permission block while offline', async () => {
  vi.mocked(networkInterfaces).mockReturnValue({})
  socket.error = Object.assign(new Error('No route to host'), { code: 'EHOSTUNREACH' })
  adv.publish(advert)
  await vi.advanceTimersByTimeAsync(2000)
  expect(adv.onFailure).not.toHaveBeenCalled()
})

it('handles a fatal socket error through the Bonjour error callback', async () => {
  adv.publish(advert)
  await vi.advanceTimersByTimeAsync(1000)
  socket.emit('error', Object.assign(new Error('Permission denied'), { code: 'EACCES' }))
  expect(adv.onFailure).toHaveBeenCalledTimes(1)
})

it('does not turn a warning from an unused multicast interface into a failure', async () => {
  adv.publish(advert)
  await vi.advanceTimersByTimeAsync(1000)
  socket.emit('error', Object.assign(new Error('No route to host'), { code: 'EHOSTUNREACH' }))
  expect(adv.onFailure).not.toHaveBeenCalled()
})

it('stops retries and ignores late send results after cancellation or destruction', async () => {
  socket.error = Object.assign(new Error('send failed'), { code: 'EPERM' })
  adv.publish(advert)
  adv.stop()
  await vi.advanceTimersByTimeAsync(2000)
  expect(adv.onFailure).not.toHaveBeenCalled()
  adv.publish(advert)
  await vi.advanceTimersByTimeAsync(2000)
  expect(adv.onFailure).toHaveBeenCalledTimes(1)
  const stopped = adv.destroy?.()
  await vi.advanceTimersByTimeAsync(10)
  await stopped
  const sent = socket.sent
  await vi.advanceTimersByTimeAsync(10_000)
  expect(socket.sent).toBe(sent)
  expect(socket.close).toHaveBeenCalledTimes(1)
  expect(adv.onFailure).toHaveBeenCalledTimes(1)
  expect(adv.onRecovery).not.toHaveBeenCalled()
})
