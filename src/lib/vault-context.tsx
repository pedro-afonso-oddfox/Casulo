import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import * as storage from './storage'
import { biometricPromptActive } from './biometric'
import { onBeforeLangReload } from '../i18n'
import { newAuthorId, type Vault } from './types'
import { setAuthor } from './api'
import { appName } from './install'

type Status = 'loading' | 'locked' | 'open'

interface Ctx {
  status: Status
  vault: Vault
  mode: storage.LockMode
  key: CryptoKey | null
  update: (fn: (v: Vault) => Vault) => void
  unlock: (pin: string) => Promise<void>
  /** Entra com a passkey (impressão digital/rosto), se estiver ligada. */
  unlockPasskey: () => Promise<void>
  hasPasskey: boolean
  enablePasskey: (pin: string) => Promise<void>
  disablePasskey: () => Promise<void>
  /** Entra com o código de recuperação; depois é preciso escolher um código novo. */
  unlockRecovery: (code: string) => Promise<void>
  /** Sai imediatamente para outro site; se houver código, bloqueia a app. */
  panic: () => void
  lock: () => void
  setPin: (pin: string, kind?: storage.PinKind) => Promise<void>
  /** Tipo do código (algarismos ou palavra-passe com letras). */
  pinKind: storage.PinKind
  /**
   * Aberto com o código de coação: mostra um Casulo vazio e nada é gravado. Não aparece em lado
   * nenhum do ecrã (quem obrigou a abrir não pode perceber); serve só para as Definições não
   * revelarem o código de coação.
   */
  decoy: boolean
  /** Código de recuperação acabado de gerar, para mostrar uma única vez. */
  recoveryCode: string | null
  clearRecoveryCode: () => void
  hasRecovery: boolean
  /** Algarismos do código, se já forem conhecidos (códigos antigos: só depois da primeira entrada). */
  pinLength: number | undefined
  /** Entrou com o código de recuperação e ainda não escolheu um código novo. */
  needsNewPin: boolean
  removePin: () => Promise<void>
  replaceVault: (v: Vault) => Promise<void>
  wipe: () => Promise<void>
}

const VaultCtx = createContext<Ctx | null>(null)

export function useVault(): Ctx {
  const c = useContext(VaultCtx)
  if (!c) throw new Error('VaultProvider em falta')
  return c
}

export function VaultProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading')
  const [vault, setVault] = useState<Vault | null>(null)
  const [mode, setMode] = useState<storage.LockMode>('device')
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null)
  const [hasRecovery, setHasRecovery] = useState(false)
  const [pinLength, setPinLength] = useState<number | undefined>(undefined)
  const [needsNewPin, setNeedsNewPin] = useState(false)
  const [hasPasskey, setHasPasskey] = useState(false)
  const [pinKind, setPinKind] = useState<storage.PinKind>('digits')
  const [decoy, setDecoy] = useState(false)
  const keyRef = useRef<CryptoKey | null>(null)
  const saveTimer = useRef<number | undefined>(undefined)
  const pending = useRef<Vault | null>(null)

  const flush = useCallback(async () => {
    window.clearTimeout(saveTimer.current)
    if (pending.current && keyRef.current) {
      const v = pending.current
      pending.current = null
      await storage.saveVault(keyRef.current, v)
    }
  }, [])

  useEffect(() => {
    ;(async () => {
      const meta = await storage.getMeta()
      setHasRecovery(!!meta?.wrapRec)
      setHasPasskey(storage.metaHasBiometric(meta))
      setPinLength(meta?.pinLength)
      setPinKind(meta?.pinKind ?? 'digits')
      if (!meta) {
        const { key, vault } = await storage.initDevice()
        keyRef.current = key
        setVault(vault)
        setStatus('open')
      } else if (meta.mode === 'device') {
        const { key, vault } = await storage.unlockDevice()
        keyRef.current = key
        setVault(vault)
        setStatus('open')
      } else {
        setMode('pin')
        // Recarga por mudança de língua ou de país: continua aberto, sem pedir o PIN.
        const opened = await storage.unlockAfterReload()
        if (opened) {
          keyRef.current = opened.key
          setVault(opened.vault)
          setStatus('open')
        } else setStatus('locked')
      }
    })()
  }, [])

  // Antes de a língua recarregar a app: grava o que falta e deixa a chave para a recarga.
  useEffect(() => onBeforeLangReload(async () => {
    await flush()
    if (mode === 'pin' && status === 'open' && keyRef.current) await storage.stashKeyForReload(keyRef.current)
  }), [flush, mode, status])

  const update = useCallback((fn: (v: Vault) => Vault) => {
    setVault(prev => {
      if (!prev) return prev
      const next = fn(prev)
      pending.current = next
      window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(flush, 300)
      return next
    })
  }, [flush])

  const forget = useCallback(() => {
    keyRef.current = null
    setVault(null)
    setDecoy(false)
  }, [])

  const lock = useCallback(() => {
    void flush().then(() => {
      if (mode === 'pin') { forget(); setStatus('locked') }
    })
  }, [flush, forget, mode])

  const panic = useCallback(() => {
    void flush()
    history.replaceState(null, '', location.pathname + '#/')
    if (mode === 'pin') { forget(); setStatus('locked') }
    // Site do tempo: o IPMA em Portugal; noutros países um site internacional, para não destoar.
    const country = vault?.settings.country ?? 'PT'
    location.replace(country === 'PT' ? 'https://www.ipma.pt/pt/index.html' : 'https://www.accuweather.com')
  }, [flush, forget, mode, vault?.settings.country])

  const unlock = useCallback(async (pin: string) => {
    const { key, vault, decoy } = await storage.unlockPin(pin)
    // Sem chave (código de coação), nada do que se fizer a seguir é gravado.
    setDecoy(!!decoy)
    const meta = await storage.getMeta()
    setPinLength(meta?.pinLength)
    setPinKind(meta?.pinKind ?? 'digits')
    setHasPasskey(storage.metaHasBiometric(meta))
    setHasRecovery(!!meta?.wrapRec)
    keyRef.current = key
    setVault(vault)
    setStatus('open')
  }, [])

  const unlockPasskey = useCallback(async () => {
    const { key, vault } = await storage.unlockPasskey().catch((e: unknown) => {
      // O sistema apagou o segredo (dedo/rosto novo): o botão deixa de aparecer até voltar a ativar.
      if (e instanceof Error && e.message === 'bio-invalidated') setHasPasskey(false)
      throw e
    })
    keyRef.current = key
    setVault(vault)
    setStatus('open')
  }, [])

  const enablePasskey = useCallback(async (pin: string) => {
    // O nome que aparece no gestor de passkeys segue o nome da app (discreto, se for o caso).
    await storage.enablePasskey(pin, appName())
    setHasPasskey(true)
  }, [])

  const disablePasskey = useCallback(async () => {
    await storage.disablePasskey()
    setHasPasskey(false)
  }, [])

  const unlockRecovery = useCallback(async (code: string) => {
    const { key, vault } = await storage.unlockRecovery(code)
    keyRef.current = key
    setVault(vault)
    setNeedsNewPin(true)
    setStatus('open')
  }, [])

  const setPin = useCallback(async (pin: string, kind: storage.PinKind = 'digits') => {
    if (!keyRef.current || !vault) return
    await flush()
    const res = await storage.setPin(keyRef.current, vault, pin, kind)
    setPinKind(kind)
    keyRef.current = res.key
    setMode('pin')
    setHasPasskey(false)
    setHasRecovery(true)
    setPinLength(kind === 'digits' ? pin.length : undefined)
    setNeedsNewPin(false)
    setRecoveryCode(res.recoveryCode)
  }, [flush, vault])

  const clearRecoveryCode = useCallback(() => setRecoveryCode(null), [])

  const removePin = useCallback(async () => {
    if (!keyRef.current || !vault) return
    await flush()
    keyRef.current = await storage.removePin(keyRef.current, vault)
    setMode('device')
    setHasPasskey(false)
    setHasRecovery(false)
    setNeedsNewPin(false)
  }, [flush, vault])

  const replaceVault = useCallback(async (v: Vault) => {
    if (!keyRef.current) return
    // Uma gravação pendente (dos últimos 300 ms) não pode escrever por cima do cofre importado.
    window.clearTimeout(saveTimer.current)
    pending.current = null
    await storage.saveVault(keyRef.current, v)
    setVault(v)
  }, [])

  const wipe = useCallback(async () => {
    window.clearTimeout(saveTimer.current)
    pending.current = null
    await storage.wipeAll()
    location.replace(location.pathname)
  }, [])

  // Bloqueio automático quando a app fica em segundo plano (modo PIN).
  useEffect(() => {
    if (mode !== 'pin' || status !== 'open') return
    let hiddenAt = 0
    const minutes = vault?.settings.autoLockMinutes ?? 5
    const onVis = () => {
      if (biometricPromptActive()) return
      if (document.hidden) {
        hiddenAt = Date.now()
        void flush()
        if (minutes === 0) lock()
      } else if (hiddenAt && Date.now() - hiddenAt > minutes * 60_000) lock()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [mode, status, vault?.settings.autoLockMinutes, flush, lock])

  // Assinatura para a comunidade: criada na primeira vez e entregue ao cliente da API.
  useEffect(() => {
    if (status !== 'open' || !vault) return
    if (!vault.authorId) update(v => ({ ...v, authorId: newAuthorId() }))
    setAuthor(vault.authorId)
  }, [status, vault?.authorId, update]) // eslint-disable-line react-hooks/exhaustive-deps

  // Pede ao browser para não apagar os dados sozinho (é concedido sobretudo a apps instaladas).
  useEffect(() => {
    if (status !== 'open' || !vault?.settings.onboarded) return
    navigator.storage?.persisted?.().then(p => { if (!p) void navigator.storage.persist?.() }).catch(() => {})
  }, [status, vault?.settings.onboarded])

  // Gravar antes de fechar.
  useEffect(() => {
    const h = () => { void flush() }
    window.addEventListener('pagehide', h)
    return () => window.removeEventListener('pagehide', h)
  }, [flush])

  const value: Ctx = {
    status,
    vault: vault ?? (null as unknown as Vault),
    mode,
    key: keyRef.current,
    update, unlock, unlockPasskey, hasPasskey, enablePasskey, disablePasskey, unlockRecovery, panic, lock, setPin, removePin, replaceVault, wipe,
    recoveryCode, clearRecoveryCode, hasRecovery, pinLength, needsNewPin, pinKind, decoy,
  }
  return <VaultCtx.Provider value={value}>{children}</VaultCtx.Provider>
}
