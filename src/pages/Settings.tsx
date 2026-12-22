import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useVault } from '../lib/vault-context'
import { TopBar } from '../components/Layout'
import { Icon } from '../components/Icon'
import { LangPicker } from '../components/LangPicker'
import { CountryPicker } from '../components/CountryPicker'
import { PalettePicker, ThemePicker } from '../components/ThemePicker'
import { useFeatures } from '../components/Shortcuts'
import { learned } from '../lib/shortcuts'
import { CasuloLogo } from '../components/CasuloLogo'
import { OddfoxFox, oddfoxUrl } from '../components/OddfoxFox'
import { Seg, useToast } from '../components/ui'
import { BackupCard } from './DataCare'
import { pronounOptions } from './Onboarding'
import { allyRoles } from '../data/allies'
import { tr } from '../i18n'
import { DiscreetNameToggle } from '../components/InstallCard'
import { newAuthorId } from '../lib/types'
import { dataSaverMode, setDataSaverMode, systemWantsSaving, type DataSaverMode } from '../lib/dataSaver'
import { passkeySupported, prfSupported } from '../lib/passkey'
import { isNativeApp, nativeBiometric, type BiometricKind } from '../lib/biometric'
import { BIO_MAX_DAYS, PIN_LIMITS, WIPE_AFTER, clearDuress, codeSettings, setDuress, setWipeAfter, validPin, type PinKind } from '../lib/storage'

export function Settings() {
  const { vault, update, mode, setPin, removePin, lock, wipe, hasRecovery, pinKind } = useVault()
  const [changing, setChanging] = useState(false)
  // Tipo do código a criar: algarismos (por omissão) ou palavra-passe com letras, mais difícil de adivinhar.
  const [kind, setKind] = useState<PinKind>(pinKind)
  const saveCode = async (done: string) => {
    try { await setPin(pin, kind); setPinV(''); setChanging(false); toast(done) } catch (e) {
      toast(e instanceof Error && e.message === 'duress-same' ? tr('Esse é o teu código de coação. Escolhe outro.') : tr('Não foi possível guardar o código'))
    }
  }
  const codeInput = (placeholder: string, autoFocus = false) => (
    <div className="stack" style={{ gap: 6 }}>
      <Seg<PinKind> value={kind} onChange={k => { setKind(k); setPinV('') }} options={[{ id: 'digits', label: tr('Algarismos') }, { id: 'text', label: tr('Letras e números') }]} />
      <div className="row">
        <input className="input grow" type="password" inputMode={kind === 'digits' ? 'numeric' : 'text'} autoFocus={autoFocus} autoComplete="new-password" placeholder={placeholder}
          value={pin} onChange={e => setPinV(kind === 'digits' ? e.target.value.replace(/\D/g, '').slice(0, PIN_LIMITS.digits.max) : e.target.value.slice(0, PIN_LIMITS.text.max))} />
        <button className="btn" disabled={!validPin(pin, kind)} onClick={() => void saveCode(mode === 'pin' ? tr('Código mudado') : tr('Código ativo'))}>{mode === 'pin' ? tr('Guardar') : tr('Ativar')}</button>
      </div>
      <p className="xs muted">{kind === 'digits' ? tr('6 a 12 algarismos.') : tr('Pelo menos 8 caracteres. Uma frase curta que só tu saibas é muito mais difícil de adivinhar do que algarismos.')}</p>
    </div>
  )
  const toast = useToast()
  const s = vault.settings
  const [pin, setPinV] = useState('')
  const set = <K extends keyof typeof s>(k: K, v: (typeof s)[K]) => update(x => ({ ...x, settings: { ...x.settings, [k]: v } }))

  return (
    <>
      <TopBar title={tr('Definições')} back />
      <div className="page">
        <section className="card">
          <h3>{tr('Sobre ti')}</h3>
          <label className="field">{tr('Nome')}<input className="input" value={s.displayName} onChange={e => set('displayName', e.target.value)} /></label>
          {s.profile === 'ally' ? (
            <div className="row wrap">{allyRoles.map(r => <button key={r.id} className={'chip' + (s.allyRole === r.id ? ' on' : '')} onClick={() => set('allyRole', r.id)}>{r.emoji} {r.label}</button>)}</div>
          ) : (
            <div className="row wrap">{pronounOptions.map(p => <button key={p} className={'chip' + (s.pronouns === p ? ' on' : '')} onClick={() => set('pronouns', p)}>{p}</button>)}</div>
          )}
        </section>

        <section className="card">
          <h3>{tr('Perfil')}</h3>
          <Seg<'trans' | 'ally'> value={s.profile} onChange={v => { set('profile', v); if (v === 'ally' && !s.allyRole) set('allyRole', 'amigue'); location.hash = '#/' }} options={[{ id: 'trans', label: tr('Sou pessoa trans') }, { id: 'ally', label: tr('Apoio alguém') }]} />
          <p className="xs muted">{tr('Os teus dados dos dois perfis ficam guardados. Mudar de perfil só muda o que vês.')}</p>
        </section>

        <section className="card">
          <h3>{tr('Privacidade')}</h3>
          <div className="stack">
            <b className="small">{tr('Código de acesso')}</b>
            {mode === 'pin' ? (
              <div className="row wrap">
                <span className="badge mint">{tr('Ativo')}</span>
                <button className="btn sm secondary" onClick={lock}><Icon name="lock" size={16} />{tr('Bloquear agora')}</button>
                <button className="btn sm ghost" onClick={() => setChanging(c => !c)}>{tr('Mudar código')}</button>
                <button className="btn sm ghost" onClick={async () => { if (confirm(tr('Remover o código? Os dados continuam cifrados neste dispositivo.'))) { await removePin(); toast(tr('Código removido')) } }}>{tr('Remover')}</button>
              </div>
            ) : null}
            {mode === 'pin' && !hasRecovery && !changing && (
              <p className="xs" style={{ color: 'var(--amber)' }}>{tr('Ainda não tens código de recuperação. Muda o código (podes repetir o mesmo) para receberes um.')}</p>
            )}
            {mode === 'pin' && changing && codeInput(tr('Código novo'), true)}
            {mode === 'pin' ? null : codeInput(tr('Código'))}
          </div>
          {mode === 'pin' && <PasskeyRow />}
          {mode === 'pin' && <CodeProtections />}
          <label className="field">{tr('Bloquear ao sair da app')}<select className="input" value={s.autoLockMinutes} onChange={e => set('autoLockMinutes', Number(e.target.value))} disabled={mode !== 'pin'}>
              <option value={0}>{tr('Imediatamente')}</option><option value={1}>{tr('Após 1 minuto')}</option><option value={5}>{tr('Após 5 minutos')}</option><option value={30}>{tr('Após 30 minutos')}</option>
            </select>
          </label>
          <label className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
            <input type="checkbox" checked={s.disguise} onChange={e => set('disguise', e.target.checked)} style={{ marginTop: 4 }} />
            <span className="stack" style={{ gap: 2 }}>
              <b className="small">{tr('Modo privado')}</b>
              <span className="xs muted">{(s.country ?? 'PT') === 'PT' ? tr('Para quem precisa de mais privacidade. Mostra um ícone discreto (olho riscado): num toque, ou com Esc 3 vezes, sai para o site do IPMA e, se tiveres código, a app fica bloqueada.') : tr('Para quem precisa de mais privacidade. Mostra um ícone discreto (olho riscado): num toque, ou com Esc 3 vezes, sai para um site do tempo e, se tiveres código, a app fica bloqueada.')}</span>
            </span>
          </label>
          <DiscreetNameToggle />
          <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={s.discreetNotifications} onChange={e => set('discreetNotifications', e.target.checked)} /> {tr('Notificações e calendário com texto neutro')}</label>
        </section>

        <section className="card">
          <h3>{tr('Idioma')}</h3>
          <LangPicker />
          <p className="xs muted">{tr('A app volta a abrir no idioma escolhido. Os teus dados ficam iguais.')}</p>
        </section>

        <section className="card">
          <h3>{tr('País')}</h3>
          <CountryPicker />
        </section>

        <section className="card">
          <h3>{tr('Aparência')}</h3>
          <ThemePicker />
          <b className="small">{tr('Estilo de cor')}</b>
          <PalettePicker />
        </section>

        <DataSaverCard />

        <Personalize />

        <CommunityIdentity />

        <BackupCard />
        <Link to="/dados" className="item card flat" style={{ textDecoration: 'none', color: 'inherit' }}>
          <div className="grow"><h3>{tr('Como não perder os teus registos')}</h3><p className="small muted">{tr('Onde ficam, quando se podem perder e como passá-los para outro aparelho')}</p></div>
          <Icon name="chevron" />
        </Link>

        <section className="card tint-danger">
          <h3>{tr('Apagar tudo')}</h3>
          <p className="small">{tr('Remove todos os dados, fotos e o código deste dispositivo. Não há forma de recuperar.')}</p>
          <button className="btn danger" onClick={() => { if (confirm(tr('Apagar todos os dados deste dispositivo?'))) void wipe() }}><Icon name="trash" size={18} />{tr('Apagar tudo')}</button>
        </section>

        <section className="card flat">
          <h3>{tr('Como protegemos os teus dados')}</h3>
          <ul className="small" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
            <li>{tr('Sem conta, sem e-mail, sem rastreadores nem publicidade.')}</li>
            <li>{tr('Tudo é cifrado (AES-256) neste dispositivo. Com código, a chave deriva do código e nunca é guardada.')}</li>
            <li>{tr('Avaliações, locais e relatos que decidires partilhar são anónimos e moderados; não guardamos endereços IP.')}</li>
            <li>{tr('Dados de saúde e de identidade de género são categorias especiais no RGPD: tratamo-los com o mínimo possível.')}</li>
          </ul>
          <Link to="/privacidade" className="small">{tr('Ler a política de privacidade')}</Link>
        </section>
        <Link to="/sugerir" className="item card flat" style={{ textDecoration: 'none', color: 'inherit' }}>
          <div className="grow"><h3>{tr('Procurei e não encontrei')}</h3><p className="small muted">{tr('Diz-nos o que falta ou o que gostavas que existisse')}</p></div>
          <Icon name="chevron" />
        </Link>
        <div className="stack" style={{ justifyItems: 'center', gap: 4, marginTop: 8 }}>
          <CasuloLogo size={36} />
          <p className="xs muted" style={{ textAlign: 'center' }}><b>Casulo</b> · {tr('Versão 0.1 · feito com a comunidade')}</p>
        </div>
        <a href={oddfoxUrl()} target="_blank" rel="noopener noreferrer" className="item card flat" style={{ textDecoration: 'none', color: 'inherit' }}>
          <OddfoxFox size={32} />
          <div className="grow"><b className="small">{tr('Feito com cuidado pela Oddfox.')}</b><p className="xs muted">{tr('Tens uma ideia de app? Fala connosco.')}</p></div>
          <Icon name="external" size={16} />
        </a>
      </div>
    </>
  )
}

/** Desbloquear com impressão digital ou rosto (passkey com PRF). Só aparece onde funciona. */
function PasskeyRow() {
  const { hasPasskey, enablePasskey, disablePasskey, hasRecovery, pinKind } = useVault()
  const toast = useToast()
  const [asking, setAsking] = useState(false)
  const [pin, setPinV] = useState('')
  const [busy, setBusy] = useState(false)
  const [prf, setPrf] = useState<boolean | null>(null)
  const [why, setWhy] = useState('')
  const native = isNativeApp()
  // Na app das lojas: Face ID / Touch ID / impressão digital do sistema (undefined: ainda a ver).
  const [bio, setBio] = useState<BiometricKind | null | undefined>(undefined)
  useEffect(() => { if (native) void nativeBiometric().then(setBio); else void prfSupported().then(setPrf) }, [native])
  if (native) {
    if (!hasRecovery || (!bio && !hasPasskey)) return null
  // Esconde só quando o browser diz claramente que não dá (ou se a passkey já está ligada, mostra sempre).
  } else if (!passkeySupported() || !hasRecovery || (prf === false && !hasPasskey)) return null
  const title = bio === 'face' ? tr('Desbloquear com o rosto') : bio === 'finger' ? tr('Desbloquear com a impressão digital') : tr('Impressão digital ou rosto')
  const enable = async () => {
    setBusy(true)
    setWhy('')
    try { await enablePasskey(pin); setAsking(false); toast(tr('Impressão digital ou rosto ativos')) } catch (e) {
      const m = e instanceof Error ? e.message : ''
      if (m === 'PIN incorreto') toast(tr('Código incorreto'))
      else if (m === 'cancelled') toast(tr('Cancelado. Podes tentar outra vez.'))
      else if (m === 'bio-lockout') setWhy(tr('O telemóvel bloqueou a biometria por agora. Desbloqueia o telemóvel com o código dele e tenta outra vez.'))
      else if (native) setWhy(tr('Não foi possível ativar. Confirma que tens o Face ID ou uma impressão digital configurados no telemóvel.'))
      else if (m === 'prf-unsupported') setWhy(tr('O gestor de passkeys deste aparelho não dá a chave de que precisamos. No Android, confirma que o Chrome está atualizado e que as passkeys ficam no Gestor de palavras-passe da Google (Definições do Android › Palavras-passe e contas). No iPhone, precisa do iOS 18 ou mais recente. Entretanto, o código continua a funcionar.'))
      else setWhy(tr('Não foi possível ativar. Se aparecer uma lista de dispositivos, escolhe "Este dispositivo".'))
    } finally { setBusy(false); setPinV('') }
  }
  return (
    <div className="stack" style={{ gap: 6 }}>
      <b className="small">{title}</b>
      {hasPasskey ? (
        <div className="row wrap"><span className="badge mint">{tr('Ativo')}</span>
          <button className="btn sm ghost" onClick={async () => { await disablePasskey(); toast(tr('Desligado')) }}>{tr('Desligar')}</button></div>
      ) : asking ? (
        <div className="row">
          <input className="input grow" type="password" inputMode={pinKind === 'text' ? 'text' : 'numeric'} autoFocus placeholder={tr('Código atual')} value={pin}
            onChange={e => setPinV(pinKind === 'text' ? e.target.value.slice(0, PIN_LIMITS.text.max) : e.target.value.replace(/\D/g, '').slice(0, PIN_LIMITS.digits.max))} />
          <button className="btn" disabled={busy || pin.length < 4} onClick={() => void enable()}>{tr('Ativar')}</button>
        </div>
      ) : (
        <button className="btn sm secondary" style={{ justifySelf: 'start' }} onClick={() => setAsking(true)}>{tr('Ativar')}</button>
      )}
      {why && <p className="xs" style={{ color: 'var(--amber)' }} role="alert">{why}</p>}
      <p className="xs muted">{tr('Entra sem escrever o código. O código continua a funcionar e o desbloqueio nunca sai deste aparelho. Se mudares o código, tens de voltar a ativar.')}</p>
      {native && <p className="xs muted">{tr('Por segurança, se juntares um dedo ou um rosto novo ao telemóvel, isto desliga-se sozinho. E de {0} em {0} dias pedimos o código, para não o esqueceres.', BIO_MAX_DAYS)}</p>}
    </div>
  )
}

/** Comunidade: pessoas bloqueadas e assinatura deste aparelho. */
function CommunityIdentity() {
  const { vault, update } = useVault()
  const toast = useToast()
  const blocked = vault.blockedAuthors?.length ?? 0
  return (
    <section className="card">
      <h3>{tr('Comunidade')}</h3>
      <div className="row between">
        <span className="small">{blocked === 0 ? tr('Não bloqueaste ninguém.') : tr('Pessoas bloqueadas: {0}', blocked)}</span>
        {blocked > 0 && <button className="btn sm secondary" onClick={() => { if (confirm(tr('Desbloquear todas as pessoas?'))) { update(v => ({ ...v, blockedAuthors: [] })); toast(tr('Desbloqueadas')) } }}>{tr('Desbloquear todas')}</button>}
      </div>
      <p className="xs muted">{tr('O que publicas na comunidade leva uma assinatura aleatória deste aparelho, sem nome nem contacto. Serve para outras pessoas te poderem bloquear e para a moderação travar abusos. As tuas publicações ficam ligadas entre si, como com uma alcunha.')}</p>
      <button className="btn sm ghost" style={{ justifySelf: 'start' }} onClick={() => {
        if (!confirm(tr('Trocar de assinatura? O que publicares a seguir deixa de estar ligado ao que já publicaste.'))) return
        update(v => ({ ...v, authorId: newAuthorId() })); toast(tr('Assinatura trocada'))
      }}>{tr('Trocar assinatura')}</button>
    </section>
  )
}

/** Atalhos que se adaptam ao uso: ligar, ver o que foi aprendido e apagar. Tudo só neste aparelho. */
function Personalize() {
  const { vault, update } = useVault()
  const toast = useToast()
  const { list } = useFeatures()
  const adaptive = vault.settings.adaptive !== false
  const top = learned(list, vault.usage, Date.now())
  const max = Math.max(1, ...top.map(x => x.score))
  return (
    <section className="card" id="personalizar">
      <h3>{tr('Atalhos à tua medida')}</h3>
      <label className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={adaptive} onChange={e => update(v => ({ ...v, settings: { ...v.settings, adaptive: e.target.checked } }))} style={{ marginTop: 4 }} />
        <span className="stack" style={{ gap: 2 }}>
          <b className="small">{tr('Adaptar ao meu uso')}</b>
          <span className="xs muted">{tr('Os atalhos do Hoje põem à frente o que usas mais. O registo fica só neste aparelho, cifrado como o diário, e nunca é enviado. Desligado, deixa de registar.')}</span>
        </span>
      </label>
      {adaptive && (top.length ? (
        <div className="stack" style={{ gap: 6 }}>
          <span className="xs muted">{tr('O que o Casulo aprendeu')}</span>
          {top.map(({ f, score }) => (
            <div key={f.id} className="usage-bar"><span className="small">{f.title}</span><span className="usage-track"><i style={{ width: `${(score / max) * 100}%` }} /></span></div>
          ))}
        </div>
      ) : <p className="xs muted">{tr('Ainda não há histórico de uso.')}</p>)}
      <div className="row wrap">
        <Link to="/atalhos" className="btn sm secondary">{tr('Editar atalhos')}</Link>
        {(vault.usage && Object.keys(vault.usage).length > 0 || vault.lastScreen) && (
          <button className="btn sm ghost" onClick={() => {
            if (!confirm(tr('Apagar o histórico de uso? Os atalhos fixados ficam.'))) return
            update(v => ({ ...v, usage: {}, lastScreen: undefined }))
            toast(tr('Histórico de uso apagado'))
          }}><Icon name="trash" size={16} />{tr('Apagar histórico de uso')}</button>
        )}
      </div>
    </section>
  )
}

/** Poupar dados móveis: segue o telemóvel por omissão, ou fica sempre ligado/desligado. */
function DataSaverCard() {
  const [mode, setMode] = useState<DataSaverMode>(dataSaverMode)
  const system = systemWantsSaving()
  const change = (m: DataSaverMode) => { setDataSaverMode(m); setMode(m) }
  return (
    <section className="card">
      <h3>{tr('Dados móveis e bateria')}</h3>
      <label className="field">{tr('Poupar dados')}<select className="input" value={mode} onChange={e => change(e.target.value as DataSaverMode)}>
          <option value="auto">{system ? tr('Automático (ligado pelo telemóvel)') : tr('Automático (segue o telemóvel)')}</option>
          <option value="on">{tr('Sempre ligado')}</option>
          <option value="off">{tr('Desligado')}</option>
        </select>
      </label>
      <p className="xs muted">{tr('A poupar dados, o mapa só abre quando tocas em "Mostrar o mapa" e as listas da comunidade são guardadas mais tempo antes de se pedirem de novo. Os teus registos funcionam sempre sem internet.')}</p>
    </section>
  )
}

/**
 * Proteções extra do código, para quem pode ser obrigado a abrir o telemóvel (em casa, numa
 * fronteira): apagar tudo após várias tentativas erradas e um código de coação.
 */
function CodeProtections() {
  const { decoy, pinKind, pinLength } = useVault()
  const toast = useToast()
  const [info, setInfo] = useState<{ wipeAfter?: number; duress: boolean; duressWipe: boolean } | null>(null)
  const [asking, setAsking] = useState(false)
  const [code, setCode] = useState('')
  const [wipeToo, setWipeToo] = useState(false)
  const load = () => { void codeSettings().then(setInfo) }
  useEffect(load, [pinKind, pinLength])
  if (!info) return null
  // Aberto com o código de coação: mostra tudo como desligado e não muda nada a sério.
  const real = !decoy
  const duressOn = real && info.duress

  const saveDuress = async () => {
    try {
      if (real) await setDuress(code, wipeToo)
      setAsking(false); setCode(''); load(); toast(tr('Código de coação ativo'))
    } catch (e) {
      const m = e instanceof Error ? e.message : ''
      toast(m === 'duress-same' ? tr('Tem de ser diferente do teu código.') : m === 'duress-format' ? tr('Tem de ser do mesmo tipo e tamanho do teu código.') : tr('Não foi possível guardar'))
    }
  }

  return (
    <div className="stack" style={{ gap: 10 }}>
      <label className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
        <input type="checkbox" style={{ marginTop: 4 }} checked={real && !!info.wipeAfter}
          onChange={async e => {
            const on = e.target.checked
            if (on && !confirm(tr('Depois de {0} códigos errados seguidos, tudo é apagado deste aparelho, sem volta. Tens uma cópia de segurança? Ligar?', WIPE_AFTER))) return
            if (real) await setWipeAfter(on)
            load()
          }} />
        <span className="stack" style={{ gap: 2 }}>
          <b className="small">{tr('Apagar tudo após {0} códigos errados', WIPE_AFTER)}</b>
          <span className="xs muted">{tr('Se alguém tentar adivinhar o código, os dados desaparecem antes de lá chegar. Entre tentativas há esperas cada vez maiores, e avisamos quando faltarem 3. As falhas da impressão digital ou do rosto não contam.')}</span>
        </span>
      </label>

      <div className="stack" style={{ gap: 6 }}>
        <b className="small">{tr('Código de coação')}</b>
        <p className="xs muted">{tr('Um segundo código para quando te obrigam a abrir a app. Escrito no bloqueio, abre um Casulo vazio e os teus dados ficam escondidos e intactos. Também podes escolher que apague tudo em silêncio.')}</p>
        {duressOn ? (
          <div className="row wrap"><span className="badge mint">{info.duressWipe ? tr('Ativo: apaga tudo') : tr('Ativo: abre vazio')}</span>
            <button className="btn sm ghost" onClick={async () => { await clearDuress(); load(); toast(tr('Desligado')) }}>{tr('Desligar')}</button></div>
        ) : asking ? (
          <div className="stack" style={{ gap: 6 }}>
            <div className="row">
              <input className="input grow" type="password" inputMode={pinKind === 'text' ? 'text' : 'numeric'} autoFocus autoComplete="off"
                placeholder={pinKind === 'digits' && pinLength ? tr('{0} algarismos, diferente do teu código', pinLength) : tr('Diferente do teu código')} value={code}
                onChange={e => setCode(pinKind === 'text' ? e.target.value.slice(0, PIN_LIMITS.text.max) : e.target.value.replace(/\D/g, '').slice(0, PIN_LIMITS.digits.max))} />
              <button className="btn" disabled={!validPin(code, pinKind)} onClick={() => void saveDuress()}>{tr('Ativar')}</button>
            </div>
            <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={wipeToo} onChange={e => setWipeToo(e.target.checked)} /> {tr('Apagar tudo em silêncio (em vez de só mostrar um Casulo vazio)')}</label>
          </div>
        ) : (
          <button className="btn sm secondary" style={{ justifySelf: 'start' }} onClick={() => setAsking(true)}>{tr('Ativar')}</button>
        )}
        <p className="xs muted">{tr('Se mudares o código para outro tipo ou tamanho, o código de coação desliga-se.')}</p>
      </div>
    </div>
  )
}
