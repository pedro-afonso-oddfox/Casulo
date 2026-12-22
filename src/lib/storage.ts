// Camada de armazenamento: tudo o que é pessoal é guardado cifrado no IndexedDB.
// Metadados (modo, sal) não revelam conteúdo.
import { createStore, get, set, del, clear, keys, promisifyRequest } from 'idb-keyval'
import {
  decryptBytes, decryptJSON, deriveKey, encryptBytes, encryptJSON, fromB64, generateDataKey, generateRecoveryCode,
  generateDeviceKey, importDataKey, LEGACY_ITERATIONS, normalizeRecoveryCode, PBKDF2_ITERATIONS, randomBytes, toB64, type Sealed,
} from './crypto'
import { emptyVault, type Vault } from './types'
import { createPasskey, prfToKey, passkeySecret, type PasskeyWrap } from './passkey'
import { bioSecretToKey, createNativeSecret, deleteNativeSecret, isNativeApp, readNativeSecret } from './biometric'

const store = createStore('notas-db', 'kv')

export type LockMode = 'device' | 'pin'
/** Código só com algarismos (teclado numérico) ou palavra-passe com letras. */
export type PinKind = 'digits' | 'text'

/** Limites do código: algarismos 6 a 12, palavra-passe 8 a 64 caracteres. */
export const PIN_LIMITS = { digits: { min: 6, max: 12 }, text: { min: 8, max: 64 } } as const
export function validPin(pin: string, kind: PinKind): boolean {
  const { min, max } = PIN_LIMITS[kind]
  return pin.length >= min && pin.length <= max && (kind === 'text' || /^\d+$/.test(pin))
}

/** Quantas tentativas erradas apagam tudo, quando a pessoa liga essa opção. */
export const WIPE_AFTER = 10

interface Meta {
  v: 1
  mode: LockMode
  salt?: string
  /** Iterações do PBKDF2 do código (sem valor: LEGACY_ITERATIONS). */
  iterations?: number
  /** Iterações do código de recuperação, quando são diferentes das do código. */
  recIterations?: number
  /** Tentativas falhadas consecutivas (para atrasar ataques de força bruta) */
  failures?: number
  lockedUntil?: number
  /** Chave de dados embrulhada com a chave do PIN (formato com recuperação). */
  wrapPin?: Sealed
  /** A mesma chave de dados, embrulhada com a chave do código de recuperação. */
  wrapRec?: Sealed
  recSalt?: string
  /** Passkey: a mesma chave de dados, embrulhada com o segredo PRF do autenticador. */
  passkey?: PasskeyWrap & { wrap: Sealed }
  /** Apps das lojas: a chave de dados embrulhada com o segredo guardado na Keychain/Keystore (biometria). */
  bio?: { wrap: Sealed }
  /** Última vez que o código foi escrito: a biometria deixa de servir ao fim de BIO_MAX_DAYS sem ele. */
  pinAt?: number
  /** Número de algarismos do código, para o ecrã de bloqueio mostrar os pontos certos (só em 'digits'). */
  pinLength?: number
  /** Tipo de código; sem valor: algarismos. */
  pinKind?: PinKind
  /** Opcional: ao fim de tantas tentativas erradas seguidas (código ou recuperação), apaga tudo. */
  wipeAfter?: number
  /**
   * Código de coação: outro código que, escrito no bloqueio, abre um Casulo vazio (os dados verdadeiros
   * ficam intactos e escondidos) ou, com wipe, apaga tudo em silêncio e recomeça com esse código.
   * Guarda só uma verificação cifrada com a chave derivada dele, nunca o código.
   */
  duress?: { salt: string; iterations: number; check: Sealed; wipe?: boolean }
}

const META = 'meta'
/** Como no iPhone: de tempos a tempos pede o código, para não o esquecer e para um dedo à força não chegar. */
export const BIO_MAX_DAYS = 7
const DAY = 86_400_000
const VAULT = 'vault'
const DEVICE_KEY = 'device-key'
const PHOTO_PREFIX = 'photo:'

export async function getMeta(): Promise<Meta | undefined> {
  return get<Meta>(META, store)
}

export async function isInitialised(): Promise<boolean> {
  return (await getMeta()) !== undefined
}

/** Primeira utilização: sem conta, sem PIN, chave aleatória do dispositivo. */
export async function initDevice(): Promise<{ key: CryptoKey; vault: Vault }> {
  const key = await generateDeviceKey()
  const vault = emptyVault()
  await set(DEVICE_KEY, key, store)
  await set(META, { v: 1, mode: 'device' } satisfies Meta, store)
  saved = {}
  await saveVault(key, vault)
  return { key, vault }
}

export async function unlockDevice(): Promise<{ key: CryptoKey; vault: Vault }> {
  const key = await get<CryptoKey>(DEVICE_KEY, store)
  if (!key) throw new Error('Chave do dispositivo em falta')
  return { key, vault: await loadVault(key) }
}

// Mudar de língua ou de país recarrega a app. Para não pedir o PIN outra vez, a chave aberta
// (não exportável: nem a app a consegue ler) passa a recarga guardada aqui, só por uns segundos.
// O arranque seguinte apaga-a sempre, use-a ou não.
const RELOAD_KEY = 'reload-key'
const RELOAD_MAX_MS = 15_000

export async function stashKeyForReload(key: CryptoKey): Promise<void> {
  await set(RELOAD_KEY, { key, at: Date.now() }, store)
}

/** Abre o cofre com a chave deixada antes da recarga, se ainda for recente. */
export async function unlockAfterReload(): Promise<{ key: CryptoKey; vault: Vault } | null> {
  const stash = await get<{ key: CryptoKey; at: number }>(RELOAD_KEY, store)
  if (!stash) return null
  await del(RELOAD_KEY, store)
  const age = Date.now() - stash.at
  if (!(stash.key instanceof CryptoKey) || age < 0 || age > RELOAD_MAX_MS) return null
  try { return { key: stash.key, vault: await loadVault(stash.key) } } catch { return null }
}

export class LockedOutError extends Error {
  constructor(public until: number) { super('locked') }
}

/** Código errado. remaining: tentativas até tudo ser apagado (só com essa opção ligada). */
export class WrongCodeError extends Error {
  constructor(message: string, public remaining?: number) { super(message) }
}

/** Foram tentativas erradas a mais com "apagar tudo" ligado: os dados já foram apagados. */
export class WipedError extends Error {
  constructor() { super('wiped') }
}

/**
 * Atrasa tentativas falhadas (PIN ou código de recuperação): após 5 falhas, 30 s, 60 s, 120 s, ...
 * Com "apagar tudo" ligado, ao chegar a wipeAfter apaga tudo. Falhas da biometria não contam.
 */
async function registerFailure(meta: Meta): Promise<number | undefined> {
  const failures = (meta.failures ?? 0) + 1
  if (meta.wipeAfter && failures >= meta.wipeAfter) {
    await wipeAll()
    throw new WipedError()
  }
  const lockedUntil = failures >= 5 ? Date.now() + 30_000 * 2 ** (failures - 5) : undefined
  await set(META, { ...meta, failures, lockedUntil }, store)
  return meta.wipeAfter ? meta.wipeAfter - failures : undefined
}

const DURESS_MARK = new TextEncoder().encode('casulo-coacao-v1')

async function isDuress(pin: string, d: NonNullable<Meta['duress']>): Promise<boolean> {
  try {
    const out = await decryptBytes(await deriveKey(pin, fromB64(d.salt), d.iterations), d.check)
    return out.length === DURESS_MARK.length && out.every((b, i) => b === DURESS_MARK[i])
  } catch { return false }
}

/** Casulo vazio para mostrar com o código de coação: parece uma app acabada de configurar. */
function decoyVault(): Vault {
  const v = emptyVault()
  return { ...v, settings: { ...v.settings, onboarded: true } }
}

const pinIterations = (m: Meta) => m.iterations ?? LEGACY_ITERATIONS
const recIterations = (m: Meta) => m.recIterations ?? m.iterations ?? LEGACY_ITERATIONS

async function pinMeta(): Promise<Meta> {
  const meta = await getMeta()
  if (!meta || meta.mode !== 'pin' || !meta.salt) throw new Error('Sem PIN definido')
  if (meta.lockedUntil && meta.lockedUntil > Date.now()) throw new LockedOutError(meta.lockedUntil)
  return meta
}

export async function unlockPin(pin: string): Promise<{ key: CryptoKey | null; vault: Vault; decoy?: boolean }> {
  const meta = await pinMeta()
  const kek = await deriveKey(pin, fromB64(meta.salt!), pinIterations(meta))
  try {
    // Formato antigo (sem recuperação): a chave do PIN cifra os dados diretamente.
    const raw = meta.wrapPin ? await decryptBytes(kek, meta.wrapPin) : null
    const key = raw ? await importDataKey(raw) : kek
    const vault = await loadVault(key)
    // Códigos criados antes de se guardar o comprimento: fica registado na primeira entrada certa.
    const newLength = meta.pinLength !== pin.length
    if (newLength) meta.pinLength = pin.length
    // Data da última entrada com o código (gravada no máximo de 6 em 6 horas, para não escrever sempre).
    const stale = !meta.pinAt || Date.now() - meta.pinAt > DAY / 4 || meta.pinAt > Date.now()
    if (stale) meta.pinAt = Date.now()
    if (raw && pinIterations(meta) < PBKDF2_ITERATIONS) {
      // Cofre feito com menos iterações: volta a embrulhar a chave com o valor atual, uma vez só.
      const salt = randomBytes(16)
      await set(META, {
        ...meta, failures: 0, lockedUntil: undefined, salt: toB64(salt), iterations: PBKDF2_ITERATIONS,
        wrapPin: await encryptBytes(await deriveKey(pin, salt, PBKDF2_ITERATIONS), raw), recIterations: recIterations(meta),
      }, store)
    } else if (meta.failures || newLength || stale) await set(META, { ...meta, failures: 0, lockedUntil: undefined }, store)
    return { key, vault }
  } catch {
    // Código de coação: não conta como tentativa errada e não deixa rasto nos metadados.
    if (meta.duress && await isDuress(pin, meta.duress)) {
      if (!meta.duress.wipe) return { key: null, vault: decoyVault(), decoy: true }
      // Apagar em silêncio: tudo some e o Casulo recomeça, vazio, protegido com este mesmo código.
      await wipeAll()
      const fresh = await initDevice()
      const vault = decoyVault()
      const { key } = await setPin(fresh.key, vault, pin, meta.pinKind ?? 'digits')
      return { key, vault }
    }
    throw new WrongCodeError('PIN incorreto', await registerFailure(meta))
  }
}

/** Entra com o código de recuperação, quando a pessoa se esqueceu do PIN. */
export async function unlockRecovery(code: string): Promise<{ key: CryptoKey; vault: Vault }> {
  const meta = await pinMeta()
  if (!meta.wrapRec || !meta.recSalt) throw new Error('Sem código de recuperação')
  const kek = await deriveKey(normalizeRecoveryCode(code), fromB64(meta.recSalt), recIterations(meta))
  try {
    const raw = await decryptBytes(kek, meta.wrapRec)
    const key = await importDataKey(raw)
    const vault = await loadVault(key)
    if (recIterations(meta) < PBKDF2_ITERATIONS) {
      const recSalt = randomBytes(16)
      await set(META, {
        ...meta, failures: 0, lockedUntil: undefined, recSalt: toB64(recSalt), recIterations: PBKDF2_ITERATIONS,
        wrapRec: await encryptBytes(await deriveKey(normalizeRecoveryCode(code), recSalt, PBKDF2_ITERATIONS), raw),
      }, store)
    } else if (meta.failures) await set(META, { ...meta, failures: 0, lockedUntil: undefined }, store)
    return { key, vault }
  } catch {
    throw new WrongCodeError('Código de recuperação incorreto', await registerFailure(meta))
  }
}

/**
 * Liga o desbloqueio com passkey. Pede o código atual para recuperar a chave de dados (a chave em uso
 * não é exportável, de propósito). Mudar ou remover o código apaga a passkey (a chave de dados muda).
 */
export async function enablePasskey(pin: string, label: string): Promise<void> {
  const meta = await pinMeta()
  if (!meta.wrapPin) throw new Error('Formato antigo: muda o código primeiro')
  const kek = await deriveKey(pin, fromB64(meta.salt!), pinIterations(meta))
  let raw: Uint8Array<ArrayBuffer>
  try { raw = await decryptBytes(kek, meta.wrapPin) } catch { throw new Error('PIN incorreto') }
  if (isNativeApp()) {
    // App das lojas: Face ID / impressão digital do sistema, com o segredo na Keychain/Keystore.
    const secret = await createNativeSecret()
    const sealed = await encryptBytes(await bioSecretToKey(secret), raw)
    await set(META, { ...meta, passkey: undefined, bio: { wrap: sealed }, pinAt: Date.now() }, store)
    return
  }
  const { wrap, prf } = await createPasskey(label)
  const sealed = await encryptBytes(await prfToKey(prf), raw)
  await set(META, { ...meta, passkey: { ...wrap, wrap: sealed }, pinAt: Date.now() }, store)
}

export async function disablePasskey(): Promise<void> {
  const meta = await getMeta()
  if (meta?.passkey || meta?.bio) await set(META, { ...meta, passkey: undefined, bio: undefined }, store)
  await deleteNativeSecret()
}

/** Há desbloqueio por biometria que sirva aqui (passkey no browser, cofre do sistema na app). */
export function metaHasBiometric(meta: Meta | undefined): boolean {
  if (!meta) return false
  return isNativeApp() ? !!meta.bio : !!meta.passkey
}

export async function hasPasskey(): Promise<boolean> {
  return metaHasBiometric(await getMeta())
}

/** Entra com a passkey. Uma falha aqui não conta como tentativa errada (é o autenticador que verifica). */
export async function unlockPasskey(): Promise<{ key: CryptoKey; vault: Vault }> {
  const meta = await pinMeta()
  if (!metaHasBiometric(meta)) throw new Error('Sem passkey')
  if (meta.pinAt && (Date.now() - meta.pinAt > BIO_MAX_DAYS * DAY || meta.pinAt > Date.now() + DAY)) throw new Error('pin-required')
  let key: CryptoKey
  if (isNativeApp()) {
    let secret: ArrayBuffer
    try { secret = await readNativeSecret() } catch (e) {
      // Biometria mudou (dedo ou rosto novo) ou código do telemóvel removido: o segredo foi apagado pelo sistema.
      if (e instanceof Error && e.message === 'bio-invalidated') await set(META, { ...meta, bio: undefined }, store)
      throw e
    }
    key = await importDataKey(await decryptBytes(await bioSecretToKey(secret), meta.bio!.wrap))
  } else {
    const prf = await passkeySecret(meta.passkey!)
    key = await importDataKey(await decryptBytes(await prfToKey(prf), meta.passkey!.wrap))
  }
  const vault = await loadVault(key)
  if (meta.failures) await set(META, { ...meta, failures: 0, lockedUntil: undefined }, store)
  return { key, vault }
}

/** O que o ecrã de bloqueio e as Definições precisam de saber das proteções do código. */
export async function codeSettings(): Promise<{ pinKind: PinKind; wipeAfter?: number; duress: boolean; duressWipe: boolean }> {
  const m = await getMeta()
  return { pinKind: m?.pinKind ?? 'digits', wipeAfter: m?.wipeAfter, duress: !!m?.duress, duressWipe: !!m?.duress?.wipe }
}

/** Liga ou desliga "apagar tudo após WIPE_AFTER tentativas erradas". */
export async function setWipeAfter(on: boolean): Promise<void> {
  const meta = await getMeta()
  if (!meta || meta.mode !== 'pin') throw new Error('Sem PIN definido')
  await set(META, { ...meta, wipeAfter: on ? WIPE_AFTER : undefined, failures: 0, lockedUntil: undefined }, store)
}

/**
 * Define o código de coação. Tem de ser do mesmo tipo do código (e, em algarismos, com o mesmo
 * número deles, para o ecrã de bloqueio se comportar igual) e diferente do código verdadeiro.
 */
export async function setDuress(code: string, wipe: boolean): Promise<void> {
  const meta = await getMeta()
  if (!meta || meta.mode !== 'pin' || !meta.salt) throw new Error('Sem PIN definido')
  const kind = meta.pinKind ?? 'digits'
  if (!validPin(code, kind) || (kind === 'digits' && meta.pinLength && code.length !== meta.pinLength)) throw new Error('duress-format')
  try {
    const kek = await deriveKey(code, fromB64(meta.salt), pinIterations(meta))
    if (meta.wrapPin) { await decryptBytes(kek, meta.wrapPin); throw new Error('duress-same') }
  } catch (e) { if (e instanceof Error && e.message === 'duress-same') throw e }
  const salt = randomBytes(16)
  const check = await encryptBytes(await deriveKey(code, salt, PBKDF2_ITERATIONS), new Uint8Array(DURESS_MARK))
  await set(META, { ...meta, duress: { salt: toB64(salt), iterations: PBKDF2_ITERATIONS, check, wipe: wipe || undefined } }, store)
}

export async function clearDuress(): Promise<void> {
  const meta = await getMeta()
  if (meta?.duress) await set(META, { ...meta, duress: undefined }, store)
}

/** Quantos algarismos tem o código (sem valor em códigos antigos ainda não usados desde esta versão). */
export async function pinLength(): Promise<number | undefined> {
  return (await getMeta())?.pinLength
}

export async function hasRecovery(): Promise<boolean> {
  const meta = await getMeta()
  return !!meta?.wrapRec
}

/**
 * O cofre está dividido: o essencial (definições, listas pequenas) numa entrada e cada coleção que cresce
 * (diário, efeitos, tomas…) na sua. Assim, escrever uma linha no diário já não recifra os registos todos.
 * Cofres antigos (tudo numa entrada) abrem igual e passam ao novo formato na primeira gravação.
 */
export const SPLIT = ['journal', 'effects', 'doseLog', 'feelings', 'incidents', 'appointments', 'checkins', 'practiceDays', 'summaries', 'received'] as const
type SplitKey = (typeof SPLIT)[number]
const COL = 'col:'

/** Última versão gravada de cada coleção (por referência), para só gravar o que mudou. */
let saved: Partial<Record<SplitKey, unknown>> = {}

async function loadVault(key: CryptoKey): Promise<Vault> {
  saved = {}
  const sealed = await get<Sealed>(VAULT, store)
  if (!sealed) return emptyVault()
  const v = await decryptJSON<Vault>(key, sealed)
  for (const k of SPLIT) {
    const col = await get<Sealed>(COL + k, store)
    if (col) {
      const value = await decryptJSON<unknown>(key, col)
      ;(v as unknown as Record<string, unknown>)[k] = value
      saved[k] = value
    }
    // Sem entrada própria (cofre antigo): o valor veio do essencial e ainda não foi gravado à parte,
    // por isso "saved" fica vazio e a primeira gravação escreve a coleção antes de a tirar do essencial.
  }
  const base = emptyVault()
  const out = { ...base, ...v, settings: { ...base.settings, ...v.settings } }
  for (const k of SPLIT) if (k in saved) saved[k] = out[k]
  return out
}

/** Prepara as escritas: o essencial sem as coleções e cada coleção que mudou (ou todas, com all). */
async function vaultWrites(key: CryptoKey, vault: Vault, all: boolean): Promise<[string, unknown][]> {
  const core: Record<string, unknown> = { ...vault }
  const writes: [string, unknown][] = []
  for (const k of SPLIT) {
    delete core[k]
    if (all || saved[k] !== vault[k]) writes.push([COL + k, await encryptJSON(key, vault[k])])
  }
  writes.push([VAULT, await encryptJSON(key, core)])
  return writes
}

function markSaved(vault: Vault) {
  saved = {}
  for (const k of SPLIT) saved[k] = vault[k]
}

async function putAll(writes: [string, unknown][], remove: string[] = []): Promise<void> {
  await store('readwrite', s => {
    for (const [k, v] of writes) s.put(v, k)
    for (const k of remove) s.delete(k)
    return promisifyRequest(s.transaction)
  })
}

/** Grava numa só transação: se a app fechar a meio, fica a versão anterior inteira. */
export async function saveVault(key: CryptoKey, vault: Vault): Promise<void> {
  await putAll(await vaultWrites(key, vault, false))
  markSaved(vault)
}

/**
 * Recifra tudo (cofre + fotos) com uma nova chave e grava de uma só vez.
 * Primeiro cifra tudo em memória; depois grava fotos, cofre e metadados numa única
 * transação do IndexedDB. Se a app fechar a meio, fica tudo como estava (antes,
 * podia ficar parte com a chave nova e o resto com a antiga, e perdiam-se dados).
 */
async function rekey(oldKey: CryptoKey, newKey: CryptoKey, vault: Vault, finalWrites: [string, unknown][], remove: string[] = []): Promise<void> {
  const writes: [string, unknown][] = []
  for (const k of await keys(store)) {
    if (typeof k === 'string' && k.startsWith(PHOTO_PREFIX)) {
      const sealed = await get<Sealed>(k, store)
      if (sealed) writes.push([k, await encryptBytes(newKey, await decryptBytes(oldKey, sealed))])
    }
  }
  writes.push(...await vaultWrites(newKey, vault, true), ...finalWrites)
  await putAll(writes, remove)
  markSaved(vault)
}

/** Ativa (ou muda) o PIN: cria uma chave de dados nova, recifra tudo e devolve um código de recuperação novo. */
export async function setPin(oldKey: CryptoKey, vault: Vault, pin: string, kind: PinKind = 'digits'): Promise<{ key: CryptoKey; recoveryCode: string }> {
  const old = await getMeta()
  // O código de coação continua se ainda servir com o código novo (mesmo tipo e, em algarismos, o mesmo
  // número deles) e se não for igual a ele; senão é desligado. "Apagar tudo" mantém-se.
  let duress = old?.mode === 'pin' ? old.duress : undefined
  if (duress && ((old!.pinKind ?? 'digits') !== kind || (kind === 'digits' && old!.pinLength !== pin.length))) duress = undefined
  if (duress && await isDuress(pin, duress)) throw new Error('duress-same')
  const { raw, key } = await generateDataKey()
  const salt = randomBytes(16)
  const recSalt = randomBytes(16)
  const recoveryCode = generateRecoveryCode()
  const wrapPin = await encryptBytes(await deriveKey(pin, salt, PBKDF2_ITERATIONS), raw)
  const wrapRec = await encryptBytes(await deriveKey(normalizeRecoveryCode(recoveryCode), recSalt, PBKDF2_ITERATIONS), raw)
  const meta: Meta = { v: 1, mode: 'pin', salt: toB64(salt), iterations: PBKDF2_ITERATIONS, recIterations: PBKDF2_ITERATIONS, wrapPin, wrapRec, recSalt: toB64(recSalt),
    // Em palavras-passe não se guarda o comprimento: não daria nenhuma pista a quem tentasse adivinhar.
    pinLength: kind === 'digits' ? pin.length : undefined, pinKind: kind === 'text' ? 'text' : undefined,
    wipeAfter: old?.mode === 'pin' ? old.wipeAfter : undefined, duress }
  meta.pinAt = Date.now()
  await rekey(oldKey, key, vault, [[META, meta]], [DEVICE_KEY])
  // A chave de dados mudou: o segredo da biometria já não serve para nada.
  await deleteNativeSecret()
  return { key, recoveryCode }
}

export async function removePin(oldKey: CryptoKey, vault: Vault): Promise<CryptoKey> {
  const key = await generateDeviceKey()
  await rekey(oldKey, key, vault, [[DEVICE_KEY, key], [META, { v: 1, mode: 'device' } satisfies Meta]])
  await deleteNativeSecret()
  return key
}

export async function savePhoto(key: CryptoKey, id: string, data: Uint8Array<ArrayBuffer>): Promise<void> {
  await set(PHOTO_PREFIX + id, await encryptBytes(key, data), store)
}

export async function loadPhoto(key: CryptoKey, id: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const sealed = await get<Sealed>(PHOTO_PREFIX + id, store)
  return sealed ? decryptBytes(key, sealed) : undefined
}

export async function deletePhoto(id: string): Promise<void> {
  await del(PHOTO_PREFIX + id, store)
}

/** Apaga absolutamente tudo deste dispositivo. */
export async function wipeAll(): Promise<void> {
  saved = {}
  await clear(store)
  await deleteNativeSecret()
  try { localStorage.clear(); sessionStorage.clear() } catch { /* ignorado */ }
  if ('caches' in globalThis) {
    for (const name of await caches.keys()) await caches.delete(name)
  }
}

/** Cópia de segurança cifrada com uma palavra-passe escolhida no momento. */
export async function exportBackup(vault: Vault, password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await deriveKey(password, salt, PBKDF2_ITERATIONS)
  const sealed = await encryptJSON(key, vault)
  return JSON.stringify({ format: 'notas-backup', v: 1, salt: toB64(salt), iterations: PBKDF2_ITERATIONS, ...sealed })
}

export async function importBackup(text: string, password: string): Promise<Vault> {
  const data = JSON.parse(text) as { format: string; salt: string; iterations?: number } & Sealed
  if (data.format !== 'notas-backup') throw new Error('Ficheiro inválido')
  const iterations = data.iterations ?? LEGACY_ITERATIONS
  // Um ficheiro alterado não pode pôr a app a calcular sem fim (nem a enfraquecer a cifra).
  if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 5_000_000) throw new Error('Ficheiro inválido')
  const key = await deriveKey(password, fromB64(data.salt), iterations)
  const v = await decryptJSON<Vault>(key, data)
  const base = emptyVault()
  return { ...base, ...v, settings: { ...base.settings, ...v.settings } }
}
