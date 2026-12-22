import { beforeEach, describe, expect, it, vi } from 'vitest'

// Simula a app das lojas: o "cofre do sistema" é uma variável; a biometria pode ser cancelada ou mudar.
const keychain: { secret: ArrayBuffer | null; next: 'ok' | 'cancel' | 'invalidated' } = { secret: null, next: 'ok' }
vi.mock('./biometric', async (orig) => {
  const real = await orig<typeof import('./biometric')>()
  return {
    ...real,
    isNativeApp: () => true,
    createNativeSecret: async () => { keychain.secret = crypto.getRandomValues(new Uint8Array(32)).buffer; return keychain.secret },
    readNativeSecret: async () => {
      if (keychain.next === 'cancel') throw new Error('cancelled')
      if (keychain.next === 'invalidated' || !keychain.secret) { keychain.secret = null; throw new Error('bio-invalidated') }
      return keychain.secret
    },
    deleteNativeSecret: async () => { keychain.secret = null },
  }
})

const storage = await import('./storage')

async function withPin(pin: string) {
  await storage.wipeAll()
  const { key, vault } = await storage.initDevice()
  vault.settings.displayName = 'Alex'
  await storage.saveVault(key, vault)
  await storage.setPin(key, vault, pin)
}

describe('biometria nas apps das lojas', () => {
  beforeEach(() => { keychain.next = 'ok' })

  it('ativa com o código e depois abre só com a biometria', async () => {
    await withPin('246810')
    await expect(storage.enablePasskey('111111', 'x')).rejects.toThrow('PIN incorreto')
    await storage.enablePasskey('246810', 'x')
    expect(await storage.hasPasskey()).toBe(true)
    const meta = (await storage.getMeta())!
    expect(meta.bio).toBeTruthy()
    expect(meta.passkey).toBeUndefined()
    expect((await storage.unlockPasskey()).vault.settings.displayName).toBe('Alex')
  })

  it('cancelar não apaga nada; dedo novo desliga e volta a pedir o código', async () => {
    await withPin('246810')
    await storage.enablePasskey('246810', 'x')
    keychain.next = 'cancel'
    await expect(storage.unlockPasskey()).rejects.toThrow('cancelled')
    expect(await storage.hasPasskey()).toBe(true)
    keychain.next = 'invalidated'
    await expect(storage.unlockPasskey()).rejects.toThrow('bio-invalidated')
    expect(await storage.hasPasskey()).toBe(false)
    expect((await storage.unlockPin('246810')).vault.settings.displayName).toBe('Alex')
  })

  it('pede o código ao fim de alguns dias sem ele', async () => {
    await withPin('246810')
    await storage.enablePasskey('246810', 'x')
    const { set, createStore } = await import('idb-keyval')
    const meta = (await storage.getMeta())!
    await set('meta', { ...meta, pinAt: Date.now() - (storage.BIO_MAX_DAYS + 1) * 86_400_000 }, createStore('notas-db', 'kv'))
    await expect(storage.unlockPasskey()).rejects.toThrow('pin-required')
    await storage.unlockPin('246810')
    expect((await storage.unlockPasskey()).vault.settings.displayName).toBe('Alex')
  })

  it('mudar o código apaga o segredo da biometria', async () => {
    await withPin('246810')
    await storage.enablePasskey('246810', 'x')
    const { key, vault } = await storage.unlockPin('246810')
    await storage.setPin(key!, vault, '135791')
    expect(keychain.secret).toBeNull()
    expect(await storage.hasPasskey()).toBe(false)
  })
})
