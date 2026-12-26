# Casulo nas lojas (App Store e Google Play)

As apps nativas são o mesmo código da PWA (React) dentro de um invólucro **Capacitor 8**.
A PWA em casulo.space continua igual: as lojas são mais uma forma de instalar.

| Pasta / ficheiro | O que é |
|---|---|
| `capacitor.config.json` | Identificador **space.casulo.app**, nome Casulo, arranque e notificações |
| `android/` | Projeto Android Studio (alvo Android 16, API 36; mínimo Android 7) |
| `ios/` | Projeto Xcode (iPhone, iOS 15+; Swift Package Manager, sem CocoaPods) |
| `src/lib/native.ts`, `src/components/Native.tsx` | Ponte nativa: ficheiros, partilha, lembretes locais, ícone discreto, ecrã de privacidade, botão voltar |
| `src/lib/terms.ts`, `src/components/TermsSheet.tsx` | Aceitar as regras da comunidade antes de publicar (exigido pelas lojas) |
| `scripts/icones-nativos.mjs` | Gera ícones, ecrã de arranque e gráficos do Google Play (`npm run icones`) |
| `scripts/paginas-legais.mjs` | Gera casulo.space/privacidade/, /termos/ e /suporte/ em cada build |
| `scripts/capturas-lojas.mjs` | Gera as capturas de ecrã PT/EN (`npm run capturas`) |
| `store/ficha-loja.md` | Textos das fichas PT e EN |
| `store/questionarios.md` | Privacidade (Apple e Google), classificação etária, declarações, notas para a revisão |
| `store/pagamentos.md` | O que se pode vender e onde |
| `store/checklist-pedro.md` | O que só o Pedro pode fazer |
| `.github/workflows/apps-nativas.yml` | Verifica que as duas apps compilam e deixa um APK de teste |
| `.github/workflows/google-play.yml`, `android/fastlane/` | Compila, assina e envia para o Google Play; ficha PT/EN e capturas |
| `.github/workflows/app-store.yml`, `ios/fastlane/` | Compila, assina e envia para a App Store; ficha PT/EN e capturas |

## Decisões tomadas

- **Identificador `space.casulo.app`**, igual nas duas lojas. Depois da primeira publicação não pode mudar.
- **Sem contas, sem SDKs de terceiros, sem push.** Os lembretes são notificações locais agendadas no telemóvel (até 60 à frente, reagendadas sempre que a app abre).
- **Ecrã de arranque sem logótipo**, só a cor de fundo, para não revelar o Casulo a quem usa o ícone discreto.
- **Modo discreto:** no Android o nome e o ícone passam a "Notas" (dois `activity-alias`, plugin `DiscreetIconPlugin.java`). No iPhone a Apple só deixa trocar o ícone; o nome continua "Casulo" (plugin em `AppDelegate.swift`). É sempre a pessoa que escolhe, em Definições, e está explicado na revisão, para não parecer "função escondida".
- **Ecrã de privacidade** ligado por omissão: desfoca a app no seletor (iOS) e bloqueia capturas (Android). Desliga-se em Definições.
- **Sem cópias para a nuvem do Google** (`allowBackup=false`): o cofre muda de telemóvel por QR ou cópia cifrada.
- **Sem alarmes exatos** no Android (a política do Google Play limita-os); os lembretes chegam à hora com uns minutos de margem.
- **Só iPhone** na App Store (o iPad abre a versão de iPhone). Evita capturas de iPad e revisão de layout de tablet.
- **CORS:** o servidor aceita `https://localhost` (Android) e `capacitor://localhost` (iOS) (`render.yaml`, e a versão Workers do PR #21).
- As ligações partilhadas (cartões, convite) usam sempre https://casulo.space, mesmo dentro da app.

## Compilar

Precisa de Node 22.5+, e:
- Android: Android Studio (traz o SDK e o Java).
- iOS: um Mac com Xcode 16 ou mais recente.

```bash
npm ci
npm run cap:android     # compila a web, copia para android/ e abre o Android Studio
npm run cap:ios         # idem para o Xcode
```

### Android: gerar o pacote para o Google Play

1. Uma vez: criar a chave de upload e o `android/keystore.properties` (modelo em `android/keystore.properties.exemplo`). **Guardar a chave e as palavras-passe num gestor de palavras-passe.**
2. Subir `versionCode` (e `versionName`) em `android/app/build.gradle`.
3. `npm run android:aab` → `android/app/build/outputs/bundle/release/app-release.aab`.
4. Carregar o .aab na Play Console (Teste fechado primeiro, ver checklist). Aceitar a "Assinatura de apps do Google Play".

### Android: enviar a partir do GitHub (sem Android Studio)

O workflow **Google Play** (`.github/workflows/google-play.yml`, só à mão) compila num servidor do GitHub,
assina com a chave de upload, envia para uma faixa da Play Console e preenche a ficha.

1. Uma vez, segredos no GitHub: `ANDROID_KEYSTORE_B64` (o .jks em base64), `ANDROID_KEYSTORE_PASSWORD`
   (alias `casulo`) e `PLAY_SERVICE_ACCOUNT_JSON` (conta de serviço do Google Cloud com a
   "Google Play Android Developer API" ativa, convidada em Play Console › Utilizadores e autorizações
   com acesso à app: ver versões, gerir versões de teste e de produção, editar a ficha).
2. **O primeiro .aab tem de ir à mão** (a API da Google não aceita apps sem nenhum envio): correr com
   faixa "nenhuma", descarregar o .aab em Artifacts e carregá-lo em Play Console › Teste › Teste interno.
   Aceitar aí a "Assinatura de apps do Google Play".
3. Depois: faixa `internal` (teste interno), `alpha` (teste fechado) ou `production`. O versionCode sobe
   sozinho. Enquanto a app nunca saiu em nenhuma faixa, a versão fica em rascunho e lança-se à mão.
4. "preencher_ficha" envia `android/fastlane/metadata/android/<pt-PT|en-US>/` (título, descrições,
   ícone, destaque e capturas JPEG 1080×1920). Ao mudar `store/ficha-loja.md`, mudar também aqui.
5. Fica à mão na Play Console: Conteúdo da app (privacidade, segurança dos dados, público-alvo,
   classificação, apps de saúde) e países. Respostas em `store/questionarios.md`.
6. Contas pessoais novas: teste fechado com 12+ pessoas durante 14 dias seguidos antes da produção.

### iOS: enviar para a App Store

1. `npm run cap:ios`.
2. No Xcode: projeto App › Signing & Capabilities › Team = a conta de developer. O Xcode cria os certificados sozinho.
3. Subir a versão em General › Identity (Version 1.0.0, Build 1, 2, 3…).
4. Escolher "Any iOS Device (arm64)", depois Product › Archive › Distribute App › App Store Connect › Upload.
5. No App Store Connect a versão aparece em TestFlight em ~15 minutos.

### iOS: enviar a partir do GitHub (sem Mac)

O workflow **App Store** (`.github/workflows/app-store.yml`, só à mão) compila num Mac do GitHub, assina
e envia para o TestFlight, e preenche a ficha da versão. Não precisa de Xcode local nem de iPhone registado.

1. Uma vez: App Store Connect › Utilizadores e acesso › Integrações › App Store Connect API › chave de
   equipa com acesso **Admin**. Segredos no GitHub: `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` (conteúdo do
   .p8), `APPLE_TEAM_ID` e, opcional, `APP_REVIEW_PHONE` (telefone para a equipa de revisão, formato +351…).
2. Actions › App Store › Run workflow. "enviar_build" e "preencher_ficha" podem correr juntos ou à parte.
3. Cada envio cria um certificado de distribuição temporário e revoga-o no fim (as apps enviadas não são afetadas).
4. Os textos estão em `ios/fastlane/metadata/<pt-PT|en-US>/` e as capturas em `ios/fastlane/screenshots/`
   (JPEG 1320×2868, só o ecrã real da app, a partir de `npm run capturas`). Ao mudar `store/ficha-loja.md`, mudar também aqui.
5. Fica à mão no App Store Connect, uma vez: Privacidade da app, classificação etária, preço e
   disponibilidade. Depois disso, "enviar_para_revisao" escolhe o build mais recente e envia para a
   revisão; com "publicar_logo" a app sai na loja mal seja aprovada.
6. O workflow usa o Xcode final mais recente do runner. Desde abril de 2027 a Apple exige o Xcode 27.

## Atualizações

A app nativa leva a web **dentro** dela. Uma mudança no main publica o casulo.space automaticamente,
mas as apps das lojas só mudam quando se envia uma versão nova (passos acima). Juntar várias mudanças
por versão; a revisão da Apple costuma levar 1–2 dias.

## Testar sem lojas

- Android: o workflow "Apps nativas" deixa um APK de teste em Actions › execução › Artifacts. Instalar no telemóvel (permitir "fontes desconhecidas").
- iOS: Xcode › escolher o iPhone ligado por cabo › Run (precisa só de uma conta Apple gratuita durante 7 dias).

## Ícones e capturas

- `npm run icones` refaz ícones e gráficos a partir de `resources/icone-casulo.svg` e `public/icon.svg`.
- `npx vite --port 5173` e, noutro terminal, `npm run capturas` refaz as 28 capturas.
