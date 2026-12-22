import { describe, expect, it } from 'vitest'
import { createStore, set } from 'idb-keyval'
import * as storage from './storage'

async function withPin(pin: string, kind: storage.PinKind = 'digits') {
  await storage.wipeAll()
  const { key, vault } = await storage.initDevice()
  vault.settings.displayName = 'Alex'
  await storage.saveVault(key, vault)
  return storage.setPin(key, vault, pin, kind)
}

/** Tira a espera entre tentativas, para o teste não ter de esperar minutos. */
async function skipWait() {
  const meta = (await storage.getMeta())!
  await set('meta', { ...meta, lockedUntil: undefined }, createStore('notas-db', 'kv'))
}

describe('palavra-passe com letras', () => {
  it('abre com a palavra-passe e não guarda o comprimento', async () => {
    await withPin('lua cheia em agosto', 'text')
    expect((await storage.codeSettings()).pinKind).toBe('text')
    expect(await storage.pinLength()).toBeUndefined()
    await expect(storage.unlockPin('lua cheia em julho')).rejects.toThrow()
    expect((await storage.unlockPin('lua cheia em agosto')).vault.settings.displayName).toBe('Alex')
  }, 30_000)

  it('valida os limites de cada tipo', () => {
    expect(storage.validPin('12345', 'digits')).toBe(false)
    expect(storage.validPin('123456789012', 'digits')).toBe(true)
    expect(storage.validPin('1234567890123', 'digits')).toBe(false)
    expect(storage.validPin('12a456', 'digits')).toBe(false)
    expect(storage.validPin('curta', 'text')).toBe(false)
    expect(storage.validPin('bem comprida', 'text')).toBe(true)
  })
})

describe('apagar tudo após 10 códigos errados', () => {
  it('avisa quantas faltam e apaga à décima', async () => {
    await withPin('482915')
    await storage.setWipeAfter(true)
    let last: unknown
    for (let i = 1; i <= 9; i++) {
      await skipWait()
      try { await storage.unlockPin('000000') } catch (e) { last = e }
      expect(last).toBeInstanceOf(storage.WrongCodeError)
      expect((last as storage.WrongCodeError).remaining).toBe(10 - i)
    }
    await skipWait()
    await expect(storage.unlockPin('000000')).rejects.toBeInstanceOf(storage.WipedError)
    expect(await storage.getMeta()).toBeUndefined()
  }, 120_000)

  it('desligado, os erros só atrasam', async () => {
    await withPin('482915')
    await expect(storage.unlockPin('000000')).rejects.toMatchObject({ remaining: undefined })
    expect((await storage.unlockPin('482915')).vault.settings.displayName).toBe('Alex')
  }, 30_000)
})

describe('código de coação', () => {
  it('abre um Casulo vazio e deixa os dados verdadeiros intactos', async () => {
    await withPin('482915')
    await expect(storage.setDuress('482915', false)).rejects.toThrow('duress-same')
    await expect(storage.setDuress('1234', false)).rejects.toThrow('duress-format')
    await storage.setDuress('111222', false)
    const d = await storage.unlockPin('111222')
    expect(d.decoy).toBe(true)
    expect(d.key).toBeNull()
    expect(d.vault.settings.displayName).toBe('')
    expect(d.vault.settings.onboarded).toBe(true)
    // Não conta como tentativa errada.
    expect((await storage.getMeta())!.failures ?? 0).toBe(0)
    const real = await storage.unlockPin('482915')
    expect(real.decoy).toBeUndefined()
    expect(real.vault.settings.displayName).toBe('Alex')
  }, 60_000)

  it('com "apagar em silêncio", apaga tudo e recomeça protegido com esse código', async () => {
    await withPin('482915')
    await storage.setDuress('111222', true)
    const d = await storage.unlockPin('111222')
    expect(d.decoy).toBeUndefined()
    expect(d.vault.settings.displayName).toBe('')
    await expect(storage.unlockPin('482915')).rejects.toThrow()
    const again = await storage.unlockPin('111222')
    expect(again.decoy).toBeUndefined()
    expect(again.vault.settings.onboarded).toBe(true)
    expect((await storage.codeSettings()).duress).toBe(false)
  }, 60_000)

  it('mudar o código mantém a coação se o tamanho for o mesmo e não aceita o código de coação', async () => {
    const { key, recoveryCode } = await withPin('482915')
    expect(recoveryCode).toBeTruthy()
    await storage.setDuress('111222', false)
    const { vault } = await storage.unlockPin('482915')
    await expect(storage.setPin(key, vault, '111222')).rejects.toThrow('duress-same')
    const { key: k2 } = await storage.setPin(key, vault, '777888')
    expect((await storage.codeSettings()).duress).toBe(true)
    await storage.setPin(k2, vault, 'palavra secreta', 'text')
    expect((await storage.codeSettings()).duress).toBe(false)
  }, 60_000)
})
