# Segurança do Casulo

O Casulo guarda dados de saúde e de identidade de género (categorias especiais do RGPD). A regra é
simples: **o que é pessoal nunca sai do telemóvel**, e o que vai para o servidor é anónimo,
moderado e o mínimo possível.

## Como está protegido

**No telemóvel**
- Cofre cifrado com AES-256-GCM (WebCrypto). Com código, a chave de dados é aleatória e está
  embrulhada pelo código e pelo código de recuperação com PBKDF2-SHA256 de 600 000 iterações
  (valor da OWASP). Cofres antigos (310 000) passam ao valor novo na primeira entrada.
- Tentativas erradas atrasam as seguintes (30 s, 60 s, 120 s…); bloqueio automático ao sair da app.
- Código com 6 a 12 algarismos ou palavra-passe com letras (8+ caracteres; o comprimento não é guardado).
- Opcional: apagar tudo após 10 códigos errados seguidos (código ou recuperação; a biometria não conta).
- Opcional: código de coação. Abre um Casulo vazio sem gravar nada (os dados verdadeiros ficam intactos)
  ou apaga tudo em silêncio e recomeça com esse código. Só se guarda uma verificação cifrada, nunca o código.
- Impressão digital / rosto: no site, passkey com PRF (WebAuthn). Nas apps das lojas, um segredo
  aleatório de 32 bytes na Keychain (iOS: `biometryCurrentSet` + `WhenPasscodeSetThisDeviceOnly`,
  nunca vai para o iCloud) ou no Keystore (Android: biometria forte a cada leitura, ligada à cifra).
  Juntar um dedo/rosto novo apaga o segredo; o código do telemóvel não serve de alternativa; de 7
  em 7 dias a app volta a pedir o código; mudar ou tirar o código apaga o segredo.
- Cópias de segurança e passagem por QR sempre cifradas com uma palavra-passe/código.
- Android: sem cópias para a nuvem nem transferência entre aparelhos, só HTTPS, só certificados do
  sistema (um certificado instalado à mão para espiar o tráfego é recusado), ecrã protegido contra
  capturas e na lista de apps recentes, FileProvider limitado à cache, toques ignorados quando outra
  app desenha por cima (tapjacking).
- iPhone: os dados do WebView (cofre) ficam fora das cópias do iCloud e do computador.
- O código de recuperação copiado é apagado da área de transferência ao fim de 2 minutos.

**No site (casulo.space)**
- CSP sem scripts de fora nem `eval`; só fala com a API da comunidade, mapas e Google Calendar.
- Cabeçalhos: HSTS, `frame-ancestors 'none'` + `X-Frame-Options` (clickjacking), COOP, CORP,
  `Permissions-Policy` restrita, `Referrer-Policy: no-referrer`, `nosniff`.
- `/.well-known/security.txt` para quem encontrar uma falha nos poder avisar.

**No servidor da comunidade**
- Não guarda IPs: os limites usam um código diário que não deixa chegar ao IP.
- Limite de pedidos por ligação; corpo máximo 16 KB, recusado antes de ser lido.
- Moderação e painel das entidades: códigos comparados em tempo constante e, depois de 10
  tentativas erradas numa hora, a ligação fica bloqueada (força bruta).
- Página `/mod` com CSP própria (só o seu script, pelo hash), sem moldura, fora dos motores de busca.
- Cifrados com `DATA_KEY`: contactos (mentoria, entidades, pacotes), a descrição dos incidentes e o
  texto das sugestões. O que estava em claro é cifrado no arranque. Cópia diária cifrada.
- Apoio aos testemunhos e denúncias contam uma vez por dia e por ligação.

**Na publicação**
- `npm audit` pára a publicação se uma biblioteca da app tiver uma falha grave conhecida.
- Versão do wrangler fixa no GitHub Actions; ações do GitHub fixadas pelo commit (uma etiqueta
  roubada não muda o que corre) e checkout sem credenciais guardadas.

## O que só o Pedro pode fazer (contas e painéis)

Ver a lista na descrição do PR de segurança e no fio do projeto. Em resumo: verificação em dois
passos em todas as contas, DNSSEC/CAA/DMARC no domínio, regras de HSTS e WAF na Cloudflare,
proteção do ramo `main` e alertas do Dependabot no GitHub.

## Revisão

Rever este ficheiro e correr `npm audit` uma vez por mês (ver `revisao-mensal.md`).
Antes do lançamento público (31 mar 2027), vale a pena um teste de intrusão feito por fora.
