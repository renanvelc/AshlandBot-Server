# AshlandBot

Bot Discord do servidor Ashland, com Tickets, Allowlist, propostas e ranking de atendimentos.

## Requisitos

- Windows 10 ou 11
- Node.js LTS (inclui npm)
- Acesso ao Discord Developer Portal e ao servidor Discord
- Permissões do bot para criar/gerenciar canais, enviar mensagens e registrar comandos

O PM2 já é instalado como dependência do projeto. Opcionalmente, instale-o globalmente para usar os comandos sem `npx`:

```powershell
npm install --global pm2
```

## 1. Instalação

Extraia ou copie o projeto para uma pasta permanente do computador. Não execute o bot a partir de Downloads, uma pasta temporária ou um pendrive removível.

No PowerShell, dentro da raiz do projeto:

```powershell
npm install
```

Também há uma verificação opcional para Windows:

```powershell
.\scripts\install.ps1
```

Se o PowerShell bloquear scripts locais, execute apenas nesta sessão:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
```

## 2. Configuração do `.env`

O pacote de transferência inclui um `.env` já preenchido com as configurações atuais do servidor, mas com `DISCORD_TOKEN=` vazio. O novo responsável deve inserir o token correto do bot nessa linha antes de iniciar.

Para uma instalação nova, copie `.env.example` para `.env` e preencha todas as variáveis abaixo. Nunca publique ou envie o token em chats, repositórios ou logs.

- `DISCORD_TOKEN`: token secreto da aplicação Discord.
- `CLIENT_ID` e `GUILD_ID`: IDs da aplicação e do servidor.
- `VISITOR_ROLE_ID`: cargo Visitante atribuído automaticamente a usuários humanos quando entram no servidor.
- `MEMBER_JOIN_LOG_CHANNEL_ID`: canal que recebe os registros de entrada de membros.
- `MEMBER_LEAVE_LOG_CHANNEL_ID`: canal que recebe os registros de saída e o tempo de permanência dos membros.
- `MIN_ACCOUNT_AGE_DAYS`: idade mínima da conta Discord, em dias, para completar a entrada. Use `0` para desativar efetivamente a restrição; valores ausentes, vazios, inválidos ou negativos preservam a entrada normal por segurança.
- `SECURITY_LOG_CHANNEL_ID`: canal que recebe os registros de contas abaixo da idade mínima e o resultado da DM e da remoção.
- `ADMIN_ROLE_IDS`: IDs de cargos da Staff, separados por vírgula.
- `RANKING_RESET_ROLE_IDS`: cargos autorizados a usar `/ranking-reset`, separados por vírgula.
- `TICKET_PANEL_CHANNEL_ID`: canal onde `/send-ticket` publica a Central de Atendimento.
- `PROPOSTA_CHANNEL_ID` e `PROPOSTA_CATEGORY_ID`: canal da Central de Propostas e categoria dos canais de proposta.
- `SUGGESTION_CHANNEL_ID`: canal público em que mensagens textuais são transformadas em sugestões organizadas.
- `ALLOWLIST_PANEL_CHANNEL_ID`: canal público onde `/send-allowlist` publica o painel para os jogadores iniciarem a Allowlist.
- `ALLOWLIST_TICKET_CATEGORY_ID`, `SUPPORT_TICKET_CATEGORY_ID`, `DENUNCIA_TICKET_CATEGORY_ID`, `BUGS_TICKET_CATEGORY_ID`, `EVENTOS_TICKET_CATEGORY_ID`, `CREATORS_TICKET_CATEGORY_ID`, `LORE_TICKET_CATEGORY_ID`, `FINANCEIRO_TICKET_CATEGORY_ID`, `DOACOES_TICKET_CATEGORY_ID`: categorias dos tickets.
- `LOG_CHANNEL_ID`: canal que recebe transcripts.
- `ALLOWLIST_REVIEW_CHANNEL_ID`, `ALLOWLIST_ENTREVISTA_ROLE_ID`, `ALLOWLIST_APPROVED_CHANNEL_ID`, `ALLOWLIST_INTERVIEW_VOICE_CHANNEL_ID`: configuração do fluxo de Allowlist.
- `GITBOOK_RULES_URL` e `RULES_CHANNEL_ID`: URL e canal usados por `/setuprules`.

### Entrada e saída de membros

Ative **Server Members Intent** no Discord Developer Portal para que o bot receba os eventos de entrada e saída. O bot precisa de `Manage Roles` e seu cargo mais alto deve permanecer acima do cargo configurado em `VISITOR_ROLE_ID`. Nos canais de log, conceda `View Channel` e `Send Messages`.

Somente usuários humanos recebem o cargo Visitante. Entradas de bots e integrações continuam sendo registradas, mas nenhum cargo é atribuído a essas contas. O envio do log e a atribuição do cargo são independentes: a falha de uma operação não impede a outra.

Contas humanas abaixo de `MIN_ACCOUNT_AGE_DAYS` recebem uma tentativa de aviso por DM e são removidas sem banimento. Contas com exatamente o limite configurado são aceitas. A comparação usa o tempo exato em milissegundos, sem arredondar dias. Configure no canal de segurança as mesmas permissões de visualização e envio usadas pelos demais canais de log.

Se a aplicação Discord for transferida para outra conta, atualize `DISCORD_TOKEN` e `CLIENT_ID`; atualize `GUILD_ID`, canais, categorias e cargos apenas se o bot passar a atender outro servidor.

### Sistema de Sugestões

O bot observa exclusivamente o canal configurado em `SUGGESTION_CHANNEL_ID`. Mensagens textuais são republicadas como sugestões com ID persistente e recebem uma public thread de discussão. A mensagem original só é removida depois que a publicação, a thread e todos os identificadores forem persistidos com sucesso.

Ative **Message Content Intent** no Discord Developer Portal. No canal de sugestões, conceda ao bot `View Channel`, `Send Messages`, `Read Message History`, `Manage Messages`, `Create Public Threads` e `Send Messages in Threads`; não é necessário conceder `Administrator`.

Nesta etapa, somente o texto é republicado. Anexos, stickers e metadados de reply não são preservados; quando houver texto e anexo, apenas o texto será usado. Sugestões acima de 4.000 caracteres permanecem no canal e recebem um aviso temporário sem ping. Os botões já fazem parte da apresentação, mas a votação funcional será implementada na fase seguinte.

## 3. Build

```powershell
npm run build
```

Esse comando gera `dist/index.js`. O modo de produção sempre executa esse arquivo compilado.

## 4. Teste local

Com o token configurado:

```powershell
npm start
```

Verifique no console a mensagem de que o bot está online e, no Discord, confirme que ele aparece online. Use `Ctrl+C` para encerrar o teste. Na primeira conexão o bot atualiza os comandos da aplicação no servidor configurado.

## 5. PM2

Após o build, inicie o processo de produção:

```powershell
pm2 start ecosystem.config.cjs
pm2 status
pm2 logs AshlandBot
pm2 save
```

Sem instalação global, troque `pm2` por `npx pm2` nos comandos acima. O processo chama diretamente `dist/index.js`, usa modo `fork`, reinicia automaticamente após falhas e reinicia caso ultrapasse 500 MB.

## 6. Inicialização automática no Windows

Primeiro confirme que `pm2 status` mostra `AshlandBot` como `online` e execute `pm2 save`. Depois, no PowerShell aberto para o mesmo usuário que executará o bot:

```powershell
.\scripts\setup-pm2-windows.ps1
```

O script cria uma tarefa do Agendador de Tarefas para o usuário atual, sem caminhos ou nomes de usuário fixos. A cada logon ela executa `pm2 resurrect`, que restaura os processos salvos pelo `pm2 save`. Para conferir, abra o Agendador de Tarefas e procure por `AshlandBot PM2 Restore`.

Se o caminho do projeto mudar, execute novamente `pm2 start ecosystem.config.cjs`, `pm2 save` e `scripts\setup-pm2-windows.ps1` na nova pasta.

## 7. Atualizando o bot

Faça uma cópia de segurança de `.env` e da pasta `data` antes de qualquer atualização. Depois substitua apenas os arquivos do projeto que deseja atualizar, preservando `.env` e `data`, e execute:

```powershell
.\scripts\update.ps1
```

O script instala dependências, compila e reinicia o processo. Ele não apaga nem sobrescreve `.env` ou o banco SQLite.

Alternativamente:

```powershell
npm install
npm run build
pm2 restart AshlandBot
pm2 save
```

## 8. Diagnóstico

```powershell
pm2 status
pm2 logs AshlandBot
pm2 restart AshlandBot
pm2 stop AshlandBot
pm2 delete AshlandBot
pm2 save
```

Use `pm2 logs AshlandBot --lines 100` para ver as últimas mensagens. Depois de corrigir qualquer valor do `.env`, execute `pm2 restart AshlandBot`.
