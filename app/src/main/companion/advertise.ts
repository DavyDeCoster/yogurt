// Bonjour for the companion: the phone finds this computer as _yogurt._tcp on the local network.
import { Bonjour, type Service } from 'bonjour-service'
import { networkInterfaces } from 'node:os'

export type Advert = { name: string; port: number; txt: Record<string, string> }
export type Advertiser = {
  publish: (a: Advert) => void; stop: () => void; /** says goodbye on the network, then lets go */ destroy?: () => Promise<void>
  /** set by the companion: the network refused the advert (macOS Local Network permission, a firewall), so no phone can find it */
  onFailure?: () => void
  onRecovery?: () => void
}

/** mDNS through bonjour-service (plain JavaScript, so the same on Mac, Windows and Linux) */
export function bonjourAdvertiser(log: (...parts: unknown[]) => void): Advertiser {
  let bonjour: Bonjour | null = null
  let service: Service | null = null
  let current = ''
  let failed = false
  const failure = (err: NodeJS.ErrnoException, where: string) => {
    log('COMPANION', where, err.code ?? err.name)
    if (!current || failed || !['EHOSTUNREACH', 'EPERM', 'EACCES'].includes(err.code ?? '')) return
    // No route while offline is not evidence of a permission block.
    if (err.code === 'EHOSTUNREACH' && !Object.values(networkInterfaces()).flat().some((i) => i?.family === 'IPv4' && !i.internal)) return
    failed = true
    adv.onFailure?.()
  }
  const stop = () => {
    const s = service
    service = null
    current = ''
    failed = false
    try { s?.stop?.() } catch (err) { log('COMPANION', 'advert stop failed', (err as Error).name) }
  }
  const adv: Advertiser = {
    publish(a) {
      // the same advert again: nothing to do (re-announcing churns the network)
      const key = JSON.stringify(a)
      if (key === current) { if (failed) adv.onFailure?.(); return }
      stop()
      current = key
      try {
        bonjour ??= new Bonjour(undefined, (err: NodeJS.ErrnoException) => failure(err, 'mdns error'))
        const s = service = bonjour.publish({ name: a.name, type: 'yogurt', protocol: 'tcp', port: a.port, txt: a.txt })
        // The dependency patch forwards send errors and emits up only after a successful announcement.
        s.on('error', (err: NodeJS.ErrnoException) => { if (service === s) failure(err, 'advert error') })
        s.on('up', () => {
          if (service !== s) return
          if (failed) log('COMPANION', 'advert recovered')
          failed = false
          adv.onRecovery?.()
        })
        log('COMPANION', 'advertising', `pairing=${a.txt.pairing}`)
      } catch (err) { failure(err as NodeJS.ErrnoException, 'advert failed'); current = '' }
    },
    stop,
    async destroy() {
      const b = bonjour
      bonjour = null
      if (!b) return
      service = null
      current = ''
      failed = false
      // unpublishAll sends the goodbye packets; destroy closes the socket only after
      await new Promise<void>((r) => { try { b.unpublishAll(() => r()) } catch { r() } })
      await new Promise<void>((r) => { try { b.destroy(() => r()) } catch { r() } })
    },
  }
  return adv
}
