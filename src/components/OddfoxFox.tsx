import { lang } from '../i18n'

/** Cabeça da raposa da Oddfox (marca/svg/oddfox-simbolo.svg do repositório OddFox), para a linha "Feito pela Oddfox". */
export function OddfoxFox({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size * 166 / 150} viewBox="26 16 150 166" aria-hidden="true">
      <path d="M50 96 C38 56 50 30 64 24 C80 34 88 60 90 80 Z" fill="#FF5B1F" /><path d="M58 84 C52 60 58 44 65 40 C74 50 78 64 78 78 Z" fill="#16133A" />
      <path d="M110 80 C116 54 138 30 166 32 C164 58 156 80 150 96 Z" fill="#FF5B1F" /><path d="M122 78 C128 60 142 46 156 44 C154 62 148 76 144 86 Z" fill="#16133A" />
      <ellipse cx="100" cy="116" rx="64" ry="56" fill="#FF5B1F" />
      <path d="M44 124 Q100 100 156 124 Q148 172 100 174 Q52 172 44 124Z" fill="#FFFFFF" />
      <ellipse cx="78" cy="112" rx="7" ry="8.5" fill="#16133A" /><ellipse cx="122" cy="112" rx="7" ry="8.5" fill="#16133A" />
      <ellipse cx="100" cy="140" rx="10" ry="7" fill="#16133A" /><path d="M90 152 Q100 160 110 152" fill="none" stroke="#16133A" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  )
}

/** Site da Oddfox na língua da app (o site tem pt, en, fr e es), com UTM para contar as visitas vindas do Casulo. */
export function oddfoxUrl(l: string = lang): string {
  const path = l === 'pt' || l === 'br' ? 'pt/' : l === 'fr' || l === 'es' ? `${l}/` : ''
  return `https://oddfox.pt/${path}?utm_source=casulo&utm_medium=app&utm_campaign=made_by`
}
