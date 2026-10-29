# AshlandBot

Bot Discord do servidor Ashland, com tickets, propostas e ranking de atendimentos.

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
- `TICKET_PANEL_CHANNEL_ID`: canal da Central de Atendimento.
- `TICKET_PANEL_MESSAGE_ID`: mensagem pública já existente. Quando preenchido, `/send-ticket` edita essa mensagem; se o ID estiver incorreto, o comando falha sem publicar uma duplicata.
- `PROPOSTA_CHANNEL_ID` e `PROPOSTA_CATEGORY_ID`: canal da Central de Propostas e categoria dos canais de proposta.
- `SUGGESTION_CHANNEL_ID`: canal público em que mensagens textuais são transformadas em sugestões organizadas.
- `SUPPORT_TICKET_CATEGORY_ID`, `DENUNCIA_TICKET_CATEGORY_ID`, `BUGS_TICKET_CATEGORY_ID`, `EVENTOS_TICKET_CATEGORY_ID`, `CREATORS_TICKET_CATEGORY_ID`, `LORE_TICKET_CATEGORY_ID`, `FINANCEIRO_TICKET_CATEGORY_ID`, `DOACOES_TICKET_CATEGORY_ID` e `ILEGAL_TICKET_CATEGORY_ID`: categorias dos tickets existentes.
- `FRATERNIDADE_TICKET_CATEGORY_ID`, `UNIVERSIDADE_TICKET_CATEGORY_ID` e `PARCERIAS_TICKET_CATEGORY_ID`: categorias novas. Em produção Ashland, use respectivamente `1563696528206336071`, `1563696617419440238` e `1565173075849248818`. No Nexore, configure IDs próprios da guild de testes.
- `LOG_CHANNEL_ID`: canal que recebe transcripts.
- `GITBOOK_RULES_URL` e `RULES_CHANNEL_ID`: URL e canal usados por `/setuprules`.

### Entrada e saída de membros

Ative **Server Members Intent** no Discord Developer Portal para que o bot receba os eventos de entrada e saída. O bot precisa de `Manage Roles` e seu cargo mais alto deve permanecer acima do cargo configurado em `VISITOR_ROLE_ID`. Nos canais de log, conceda `View Channel` e `Send Messages`.

Somente usuários humanos recebem o cargo Visitante. Entradas de bots e integrações continuam sendo registradas, mas nenhum cargo é atribuído a essas contas. O envio do log e a atribuição do cargo são independentes: a falha de uma operação não impede a outra.

Contas humanas abaixo de `MIN_ACCOUNT_AGE_DAYS` recebem uma tentativa de aviso por DM e são removidas sem banimento. Contas com exatamente o limite configurado são aceitas. A comparação usa o tempo exato em milissegundos, sem arredondar dias. Configure no canal de segurança as mesmas permissões de visualização e envio usadas pelos demais canais de log.

Se a aplicação Discord for transferida para outra conta, atualize `DISCORD_TOKEN` e `CLIENT_ID`; atualize `GUILD_ID`, canais, categorias e cargos apenas se o bot passar a atender outro servidor.

### Atualização do painel público existente

Para atualizar o painel que já está publicado, sem criar uma segunda mensagem:

1. No Discord, ative **Configurações do usuário > Avançado > Modo desenvolvedor**. Clique com o botão direito na mensagem atual da Central de Atendimento e use **Copiar ID da mensagem**. Confirme também o ID do canal que contém essa mensagem.
2. Confirme que a mensagem foi publicada pela mesma aplicação/bot que será executada depois do deploy. O Discord não permite que um bot edite a mensagem de outro autor.
3. No `.env` de produção, mantenha os dois valores sem aspas:

   ```env
   TICKET_PANEL_CHANNEL_ID=ID_DO_CANAL_QUE_CONTEM_O_PAINEL
   TICKET_PANEL_MESSAGE_ID=ID_DA_MENSAGEM_JA_EXISTENTE
   ```

4. Carregue o ambiente atualizado no processo. No fluxo automatizado, `scripts/update.ps1` identifica `TICKET_PANEL_MESSAGE_ID` como uma variável nova e solicita seu valor antes do build e do reinício. Informe o ID da mensagem existente. Se a chave já existir no `.env`, mas estiver vazia ou incorreta, corrija-a manualmente: o script compara os nomes das variáveis e não substitui valores já presentes. O reinício feito pelo script usa `--update-env`. No fluxo manual, execute `pm2 restart AshlandBot --update-env` depois de salvar o `.env`.
5. Depois do deploy e do reinício, use `/send-ticket` **uma única vez**, com uma conta que tenha `Administrator`. O canal em que o comando é executado não altera o destino: o bot busca a mensagem no `TICKET_PANEL_CHANNEL_ID` e chama a edição da mensagem indicada por `TICKET_PANEL_MESSAGE_ID`.
6. Só considere a operação concluída ao receber a resposta ephemeral **Central de Atendimento atualizada sem criar outra mensagem**. Confirme no Discord que o ID da mensagem continua igual e que as opções novas aparecem no mesmo painel.

O bot precisa visualizar o canal, consultar o histórico e enviar mensagens nele. As proteções do comando são deliberadamente conservadoras:

- `TICKET_PANEL_MESSAGE_ID` ausente ou vazio: `/send-ticket` publica um painel novo. Não execute o comando nesse estado durante uma atualização.
- ID inexistente, ID de outro canal ou mensagem inacessível: o comando informa que a mensagem não foi encontrada e não publica outra.
- Mensagem pertencente a outro autor: o comando recusa a edição e não publica outra.
- Falha ao editar: o comando retorna erro e não usa publicação como fallback.

Não use `/setup-ticket` para esta operação. Esse comando sempre responde com um novo painel no canal da interação e, portanto, pode gerar uma duplicata.

Os cargos de encaminhamento incluem `Equipe Fraternidade` (`1521162540825186344`) e `Equipe Universidade` (`1547745286481387551`) na lista interna compartilhada por production e development. Parcerias permanece no atendimento geral e não possui cargo nem opção exclusiva de encaminhamento.

Os exemplos longos do segundo campo dos três novos modais foram condensados para até 100 caracteres, limite obrigatório de placeholder do Discord, sem alterar o sentido de cada exemplo.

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
