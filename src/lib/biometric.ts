// Desbloqueio com Face ID / Touch ID / impressão digital nas apps das lojas (iOS e Android).
// O WebView das apps não dá passkeys com PRF, por isso aqui o segredo vive no cofre do sistema:
// - iOS: Keychain com biometryCurrentSet e "WhenPasscodeSetThisDeviceOnly" (só este aparelho,
//   nunca vai para o iCloud nem para cópias, e desaparece se o código do telemóvel for removido);
// - Android: chave do Keystore que exige impressão digital forte a cada utilização (BiometricPrompt
//   ligado à operação de cifra), invalidada se alguém juntar uma impressão digital nova.
// Juntar um dedo ou um rosto novo apaga o segredo: é preciso voltar a ativar com o código.
// O segredo (32 bytes aleatórios) passa por HKDF e embrulha a chave de dados, como a passkey faz.
import { Capacitor } from '@capacitor/core'
import { fromB64, randomBytes, toB64 } from './crypto'
import { tr } from '../i18n'

const ITEM = 'casulo.unlock.v1'

export type BiometricKind = 'face' | 'finger' | 'other'

// Enquanto o pedido de Face ID / impressão digital está à vista, o sistema diz que a app foi para
// segundo plano. O bloqueio automático ignora essa "saída" (senão, com bloqueio imediato, a app
// trancava-se a meio de ativar a biometria).
let promptUntil = 0
export function biometricPromptActive(): boolean { return Date.now() < promptUntil }
async function withPrompt<T>(fn: () => Promise<T>): Promise<T> {
  promptUntil = Date.now() + 120_000
  try { return await fn() } finally { promptUntil = Date.now() + 1500 }
}

export function isNativeApp(): boolean {
  try { return Capacitor.isNativePlatform() } catch { return false }
}

async function plugin() {
  return import('@capgo/capacitor-native-biometric')
}

/** O que este telemóvel tem (null: sem biometria forte configurada ou fora da app). */
export async function nativeBiometric(): Promise<BiometricKind | null> {
  if (!isNativeApp()) return null
  try {
    const { NativeBiometric, BiometryType } = await plugin()
    const r = await NativeBiometric.isAvailable({ useFallback: false })
    // Só biometria forte: no Android a fraca (alguns desbloqueios por rosto) não pode proteger chaves.
    if (!r.isAvailable || !r.strongBiometryIsAvailable || !r.deviceIsSecure) return null
    if (r.biometryType === BiometryType.FACE_ID || r.biometryType === BiometryType.FACE_AUTHENTICATION) return 'face'
    if (r.biometryType === BiometryType.TOUCH_ID || r.biometryType === BiometryType.FINGERPRINT) return 'finger'
    return 'other'
  } catch { return null }
}

/** Erros do plugin, traduzidos para o que a app precisa de distinguir. */
function mapError(e: unknown): Error {
  const code = String((e as { code?: unknown })?.code ?? '')
  if (code === '16' || code === '11' || code === '15' || code === '17') return new Error('cancelled')
  if (code === '21') return new Error('bio-invalidated')
  if (code === '2' || code === '4') return new Error('bio-lockout')
  return new Error('bio-failed')
}

/** Cria um segredo novo e guarda-o protegido pela biometria. Devolve-o para embrulhar a chave. */
export async function createNativeSecret(): Promise<ArrayBuffer> {
  const { NativeBiometric, AccessControl } = await plugin()
  const secret = randomBytes(32)
  try { await NativeBiometric.deleteData({ key: ITEM }) } catch { /* não havia */ }
  try {
    await withPrompt(() => NativeBiometric.setData({
      key: ITEM,
      value: toB64(secret),
      accessControl: AccessControl.BIOMETRY_CURRENT_SET,
      authValidityDuration: 0,
      title: tr('Confirma para ativar'),
      negativeButtonText: tr('Cancelar'),
    }))
  } catch (e) { throw mapError(e) }
  return secret.buffer
}

/** Pede a biometria e devolve o segredo. */
export async function readNativeSecret(): Promise<ArrayBuffer> {
  const { NativeBiometric } = await plugin()
  try {
    const { value } = await withPrompt(() => NativeBiometric.getSecureData({
      key: ITEM,
      reason: tr('Desbloquear'),
      title: tr('Desbloquear'),
      negativeButtonText: tr('Usar o código'),
      // Sem "usar o código do telemóvel": quem sabe o código do telemóvel não entra por aqui.
      fallbackTitle: '',
      maxAttempts: 5,
    }))
    const bytes = fromB64(value)
    if (bytes.length !== 32) throw Object.assign(new Error('bad'), { code: '21' })
    return bytes.buffer
  } catch (e) { throw mapError(e) }
}

export async function deleteNativeSecret(): Promise<void> {
  if (!isNativeApp()) return
  try {
    const { NativeBiometric } = await plugin()
    await NativeBiometric.deleteData({ key: ITEM })
  } catch { /* não havia */ }
}

/** Transforma o segredo numa chave AES-GCM (HKDF) para embrulhar a chave de dados. */
export async function bioSecretToKey(secret: ArrayBuffer): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode('casulo-biometria-v1') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  )
}
