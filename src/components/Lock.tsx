import { useEffect, useRef, useState } from 'react'
import { useVault } from '../lib/vault-context'
import { BIO_MAX_DAYS, LockedOutError, PIN_LIMITS, WipedError, WrongCodeError } from '../lib/storage'
import { Icon } from './Icon'
import { locale, tr } from '../i18n'
import { appName } from '../lib/install'
import { isNativeApp, nativeBiometric, type BiometricKind } from '../lib/biometric'

// Ecrã de bloqueio neutro: não revela o propósito da app.
export function Lock() {
  const { unlock, unlockRecovery, hasRecovery, wipe, hasPasskey, unlockPasskey, pinLength, pinKind } = useVault()
  const text = pinKind === 'text'
  // Pontos a mostrar: o comprimento guardado do código; em códigos antigos ainda sem esse dado,
  // 6 (o mínimo atual). Quem tem um código antigo de 4 pode na mesma entrar com o botão ✓.
  const slots = pinLength ?? 6
  const [view, setView] = useState<'pin' | 'forgot' | 'wipe'>('pin')
  const [code, setCode] = useState('')
  const [confirmWipe, setConfirmWipe] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [shake, setShake] = useState(false)
  const [busy, setBusy] = useState(false)

  /** Mensagem para um erro de entrada; com "apagar tudo" ligado, avisa quando faltam poucas tentativas. */
  const failureText = (e: unknown, wrong: string) => {
    if (e instanceof WipedError) { location.replace(location.pathname); return tr('Os dados foram apagados.') }
    if (e instanceof LockedOutError) return tr('Demasiadas tentativas. Tenta de novo às {0}.', new Date(e.until).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }))
    if (e instanceof WrongCodeError && e.remaining !== undefined && e.remaining <= 3) return tr('{0} Mais {1} tentativa(s) errada(s) e tudo é apagado deste aparelho.', wrong, e.remaining)
    return wrong
  }

  const submit = async (p: string) => {
    setBusy(true)
    try { await unlock(p) } catch (e) {
      setShake(true); setPin('')
      setError(failureText(e, tr('Código incorreto')))
      window.setTimeout(() => setShake(false), 400)
    } finally { setBusy(false) }
  }

  const press = (d: string) => {
    if (busy) return
    setError('')
    const next = (pin + d).slice(0, PIN_LIMITS.digits.max)
    setPin(next)
    // Com o comprimento conhecido, entra sozinho ao chegar ao último algarismo.
    if (pinLength && next.length === pinLength) void submit(next)
  }

  const tryRecovery = async () => {
    setBusy(true); setError('')
    try { await unlockRecovery(code) } catch (e) {
      setError(failureText(e, tr('Código de recuperação incorreto')))
    } finally { setBusy(false) }
  }

  const wipeWord = tr('APAGAR')

  const [bioKind, setBioKind] = useState<BiometricKind | null>(null)
  useEffect(() => { if (hasPasskey && isNativeApp()) void nativeBiometric().then(setBioKind) }, [hasPasskey])
  const bioLabel = bioKind === 'face' ? tr('Usar o rosto') : bioKind === 'finger' ? tr('Usar a impressão digital') : tr('Usar impressão digital ou rosto')

  const tryPasskey = async (auto = false) => {
    setBusy(true); setError('')
    try { await unlockPasskey() } catch (e) {
      const m = e instanceof Error ? e.message : ''
      if (m === 'cancelled') { /* a pessoa cancelou: fica o teclado */ }
      else if (m === 'pin-required') setError(tr('Por segurança, de {0} em {0} dias pedimos o código. Depois disto, a biometria volta a funcionar.', BIO_MAX_DAYS))
      else if (m === 'bio-invalidated') setError(tr('A biometria deste telemóvel mudou (dedo ou rosto novo). Entra com o código e volta a ativar em Definições.'))
      else if (m === 'bio-lockout') setError(tr('O telemóvel bloqueou a biometria por agora. Usa o código.'))
      else if (!auto) setError(isNativeApp() ? tr('Não foi possível usar a biometria. Usa o código.') : tr('Não foi possível usar a passkey. Usa o código.'))
    } finally { setBusy(false) }
  }

  // Na app das lojas, pede logo o Face ID / a impressão digital ao abrir (uma vez por bloqueio),
  // só quando a app está à vista: o sistema recusa o pedido com a app em segundo plano.
  const autoTried = useRef(false)
  useEffect(() => {
    if (!hasPasskey || !isNativeApp() || autoTried.current) return
    const go = () => {
      if (document.hidden || autoTried.current) return
      autoTried.current = true
      document.removeEventListener('visibilitychange', go)
      void tryPasskey(true)
    }
    if (document.hidden) document.addEventListener('visibilitychange', go)
    else go()
    return () => document.removeEventListener('visibilitychange', go)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPasskey])

  useEffect(() => {
    if (view !== 'pin' || text) return
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') setPin(p => p.slice(0, -1))
      else if (e.key === 'Enter' && pin.length >= 4) void submit(pin)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (view === 'forgot') return (
    <div className="lock">
      <div className="box">
        <div className="icon-btn" style={{ width: 64, height: 64, borderRadius: 20 }}><Icon name="lock" size={28} /></div>
        <h2>{tr('Esqueci-me do código')}</h2>
        {hasRecovery ? (<>
          <p className="muted small">{tr('Escreve o código de recuperação que guardaste quando ativaste o código.')}</p>
          <input className="input" style={{ textAlign: 'center', letterSpacing: '.08em', fontFamily: 'ui-monospace, monospace' }} autoCapitalize="characters" autoComplete="off" spellCheck={false}
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" value={code} onChange={e => { setCode(e.target.value.toUpperCase()); setError('') }} onKeyDown={e => e.key === 'Enter' && code.replace(/[^0-9A-Z]/gi, '').length >= 20 && tryRecovery()} />
          <p className="small" style={{ color: 'var(--danger)', minHeight: 21 }} role="alert">{error}</p>
          <button className="btn block" disabled={busy || code.replace(/[^0-9A-Z]/gi, '').length < 20} onClick={tryRecovery}>{busy ? tr('A verificar…') : tr('Entrar')}</button>
        </>) : (
          <p className="muted small">{tr('Este código foi criado antes de existir o código de recuperação. Sem o código, os dados não podem ser abertos por ninguém, nem por nós.')}</p>
        )}
        <button className="btn ghost block" onClick={() => { setView('wipe'); setError('') }}>{tr('Não tenho o código de recuperação')}</button>
        <button className="btn ghost block" onClick={() => { setView('pin'); setError(''); setCode('') }}>{tr('Voltar')}</button>
      </div>
    </div>
  )

  if (view === 'wipe') return (
    <div className="lock">
      <div className="box">
        <div className="icon-btn" style={{ width: 64, height: 64, borderRadius: 20, color: 'var(--danger)' }}><Icon name="trash" size={28} /></div>
        <h2>{tr('Apagar tudo e recomeçar')}</h2>
        <p className="small">{tr('Os dados estão cifrados com o teu código e não há outra forma de os abrir. Podes apagar tudo deste telemóvel e começar do zero.')}</p>
        <p className="small muted">{tr('Se tiveres uma cópia de segurança, podes importá-la depois em Definições.')}</p>
        <label className="field" style={{ width: '100%' }}>{tr('Para confirmar, escreve {0}', wipeWord)}
          <input className="input" style={{ textAlign: 'center' }} autoComplete="off" value={confirmWipe} onChange={e => setConfirmWipe(e.target.value)} />
        </label>
        <button className="btn danger block" disabled={confirmWipe.trim().toUpperCase() !== wipeWord.toUpperCase()} onClick={() => void wipe()}>{tr('Apagar tudo e recomeçar')}</button>
        <button className="btn ghost block" onClick={() => { setView('pin'); setConfirmWipe('') }}>{tr('Voltar')}</button>
      </div>
    </div>
  )

  return (
    <div className="lock">
      <div className="box">
        <div className="icon-btn" style={{ width: 64, height: 64, borderRadius: 20 }}><Icon name="lock" size={28} /></div>
        <h2>{appName()}</h2>
        <p className="muted small">{tr('Introduz o código')}</p>
        {text ? (<>
          {/* Palavra-passe com letras: campo de texto em vez do teclado numérico. */}
          <form style={{ width: '100%' }} onSubmit={e => { e.preventDefault(); if (pin.length >= 1 && !busy) void submit(pin) }}>
            <input className={'input' + (shake ? ' shake' : '')} style={{ textAlign: 'center' }} type="password" autoFocus autoComplete="current-password"
              autoCapitalize="off" autoCorrect="off" spellCheck={false} maxLength={PIN_LIMITS.text.max} aria-label={tr('Código')}
              value={pin} onChange={e => { setPin(e.target.value); setError('') }} />
          </form>
          <p className="small" style={{ color: 'var(--danger)', minHeight: 21 }} role="alert">{error}</p>
          <button className="btn block" disabled={busy || pin.length < 1} onClick={() => void submit(pin)}>{busy ? tr('A verificar…') : tr('Entrar')}</button>
        </>) : (<>
        <div className={'dots' + (shake ? ' shake' : '')} aria-label={tr('{0} dígitos', pin.length)}>
          {Array.from({ length: Math.max(slots, pin.length) }).map((_, i) => <span key={i} className={i < pin.length ? 'on' : ''} />)}
        </div>
        <p className="small" style={{ color: 'var(--danger)', minHeight: 21 }} role="alert">{error}</p>
        <div className="pad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <button key={d} onClick={() => press(d)}>{d}</button>)}
          <button className="blank" onClick={() => setPin(p => p.slice(0, -1))} aria-label={tr('Apagar')}><Icon name="back" /></button>
          <button onClick={() => press('0')}>0</button>
          <button className="blank" onClick={() => pin.length >= 4 && submit(pin)} aria-label={tr('Entrar')} disabled={pin.length < 4}>
            <Icon name="check" />
          </button>
        </div>
        </>)}
        {hasPasskey && <button className="btn secondary small" disabled={busy} onClick={() => void tryPasskey()}><Icon name="lock" size={16} />{bioLabel}</button>}
        <button className="btn ghost small" onClick={() => { setView('forgot'); setError(''); setPin('') }}>{tr('Esqueci-me do código')}</button>
      </div>
    </div>
  )
}
