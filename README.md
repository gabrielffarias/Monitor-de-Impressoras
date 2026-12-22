# 🖨️ Monitor de Impressoras

Monitor leve de impressoras de rede. Um agente pequeno lê as impressoras por SNMP no servidor de impressão e manda para uma API na nuvem. O resto é um painel para deixar numa TV, um admin para cuidar do parque e do estoque de suprimentos, alertas no Telegram e um app Android.

Não precisa de servidor próprio: a API e as páginas rodam na **Vercel** e os dados ficam num **Postgres (Neon)**, tudo dentro do plano gratuito para um parque de algumas dezenas de impressoras.

**[▶ Ver a demonstração](https://monitor-impressoras-demo.vercel.app)** (impressoras e dados inventados) · **[📱 Baixar o app Android](../../releases/latest/download/monitor-impressoras.apk)**

![Painel da TV](docs/painel-tv.png)

<p>
  <img src="docs/detalhes.png" alt="Detalhes de uma impressora" width="49%">
  <img src="docs/celular.png" alt="Painel no celular" width="24%">
</p>

## O que ele faz

**Painel da TV**
- Um card por impressora com o nível de cada toner, cilindros, contadores (P&B, cor, A3) e o modelo.
- Separa o que **precisa de atenção** do que está **em ordem**. As impressoras sem comunicação ficam só numa faixa amarela no topo, sem ocupar espaço.
- **Crítico** é toner em 2% ou menos e **fila travada** (trabalho esperando papel/recurso, que para a impressora).
- Mensagens da impressora traduzidas para português e separadas em **alertas** (atolamento, porta aberta, resíduo cheio) e **informativos** (bandeja vazia, NTP, cilindro perto do fim: nada a fazer agora).
- Previsão de quantos dias falta para cada toner acabar.
- Rola sozinho na TV, se atualiza sozinho e respeita um horário de funcionamento (fora dele não consulta o banco).

**Admin** (com login), tudo em abas na mesma página
- **Painel**: o mesmo painel da TV.
- **Impressoras**: cadastro por IP (pode colar vários de uma vez), apelido, edifício, patrimônio, modelo e exportação para Excel.
- **Estoque**: entrada lendo o PDF da nota fiscal (DANFE), **baixa automática** quando detecta a troca de um toner, cilindro, fusor ou recipiente de resíduo, rendimento real de cada suprimento e sugestão do que pedir ao almoxarifado central.
- **Relatórios**
  - **Uso e saúde**: ranking das impressoras com nota de saúde de 0 a 100 (desgaste desde a última revisão, erros e atolamentos, trocas antes da hora, quedas, sobrecarga), uso médio por mês, contador total e **custo de suprimento por página**. Ordena por candidatas a troca, pior saúde, mais usadas ou mais caras.
  - **Revisão geral**: quando a máquina recebe peças novas, um botão registra o dia e o contador. O contador da impressora continua, mas o uso para decidir troca passa a contar dali.
  - **Tempo de resolução** (opcional, ligado em Configurações): quanto cada problema ficou na impressora até sumir.
  - **Fechamento do mês**: páginas por edifício, paradas ou sobrecarregadas, trocas antes da hora e contadores com exportação para Excel.
  - **Resumo interno no dia 1** (Telegram e celular): páginas, custo, saúde do parque e quem precisa de atenção.
- **Histórico do equipamento** na ficha: mudanças de lugar, de IP e troca da máquina (detectada pelo serial).
- **Usuários** e **Configurações** (intervalo de leitura, horário, edifícios, chave da TV).
- **Ficha da impressora**: histórico de trocas, rendimento, eventos e anotações da equipe.

**Telegram**: toner crítico, fila travada, peça acabando, impressora que parou de responder e voltou, trocas de suprimento e estoque abaixo do mínimo.

**App Android**: painel feito para o celular (só ver as impressoras, tocar para os detalhes) e estoque com consulta e entrada/saída rápida. **Notificação push** no mesmo instante em que o agente lê: toner crítico, fila travada, peça acabando, impressora sem comunicação. Na primeira vez pede o endereço do painel, o usuário e a senha. Nada fica fixo no app, então ele serve para qualquer instalação.

**Usuários com perfil**: **Admin** mexe em tudo; **Só painel** vê o painel e o estoque, sem mudar nada (ideal para a TV e para quem só acompanha).

## Como funciona

```mermaid
flowchart LR
  I[Impressoras] -- SNMP --> A[Agente<br/>servidor de impressão]
  A -- "HTTPS (a cada 2 min)" --> API[API na Vercel]
  API <--> DB[(Postgres / Neon)]
  API --> TV[Painel da TV]
  API --> ADM[Admin]
  API --> APP[App Android]
  API --> TG[Telegram]
```

As impressoras normalmente só conversam com o servidor de impressão. Por isso o agente roda lá e só faz conexões **de saída**: pergunta à API quais IPs ler, lê todos por SNMP e devolve o resultado. A lista de impressoras, o intervalo e o horário são configurados no admin, e o agente busca a configuração a cada ciclo.

O servidor (funções da Vercel) normaliza os dados, guarda a última leitura e um histórico diário pequeno, detecta trocas de suprimento, dá baixa no estoque e manda os alertas.

## Estrutura

```
api/            funções da Vercel (agente, painel, admin, estoque, relatórios, ficha)
lib/            banco, login, normalização dos dados SNMP, estoque, histórico, Telegram
public/         páginas (HTML + JS puro, sem build): painel, admin, estoque, relatórios, ficha
  pt.js         tradução das peças e mensagens das impressoras para português
  demo.js       dados inventados da demonstração
agente/         agente em Go (Windows/Linux, sem dependências)
app-android/    app Android (WebView com tela de login)
dev-server.js   servidor local para testes
```

## Instalar

1. **Faça um fork** deste repositório e importe-o na [Vercel](https://vercel.com/new) (Framework: *Other*). As configurações de build já estão no `vercel.json`.
2. Na Vercel, em **Storage**, conecte um banco **Neon** ao projeto (cria o `DATABASE_URL`). As tabelas são criadas sozinhas no primeiro acesso.
3. Cadastre as variáveis (modelo em [`.env.example`](.env.example)):

   | Variável | Para quê |
   |---|---|
   | `AGENT_TOKEN` | senha do agente (a mesma do `agente.json`) |
   | `ADMIN_PASSWORD` | senha do primeiro usuário e senha de emergência |
   | `ADMIN_USER` | nome do primeiro usuário (padrão `admin`) |
   | `VIEW_KEY` | chave inicial do painel da TV |
   | `EDIFICIOS` | opcional: edifícios iniciais, separados por vírgula |
   | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | opcional: alertas no Telegram |
   | `FIREBASE_SERVICE_ACCOUNT`, `FIREBASE_APP_CONFIG` | opcional: notificações no app (veja abaixo) |

4. Abra `/admin`, entre com o usuário e a senha e cadastre as impressoras.
5. Instale o **agente** no servidor de impressão: veja [`agente/LEIA-ME.md`](agente/LEIA-ME.md).
6. No admin, aba **Usuários**, crie um usuário de perfil **Só painel** (ex.: `tv`) e entre com ele na TV. O login fica guardado.

### App Android

Baixe o `monitor-impressoras.apk` em [Releases](../../releases) e instale. O GitHub Actions gera um APK novo a cada mudança em `app-android/`.

Na primeira vez ele pede o site do painel, o usuário e a senha e abre o painel do celular (`/app`, que também funciona no navegador).

#### Notificações

1. Crie um projeto grátis no [Firebase](https://console.firebase.google.com) e adicione um app **Android** com o pacote `app.monitor.impressoras`. Baixe o `google-services.json`.
2. Em *Configurações do projeto → Contas de serviço*, clique em **Gerar nova chave privada** (baixa um JSON).
3. Na Vercel, cadastre `FIREBASE_APP_CONFIG` com o conteúdo do `google-services.json` e `FIREBASE_SERVICE_ACCOUNT` com o conteúdo da chave privada. Faça um redeploy.

O app busca a configuração no servidor ao entrar e pede permissão para notificar. Cada celular liga ou desliga na engrenagem ⚙️.

Para que as versões novas instalem **por cima** da antiga, cadastre em *Settings → Secrets and variables → Actions* os segredos `ANDROID_KEYSTORE_BASE64` (o keystore em base64) e `ANDROID_KEYSTORE_PASSWORD`. Sem eles, o APK é assinado com uma chave de teste a cada build.

## Rodar no computador

```bash
npm install
npm run dev          # http://localhost:3000  (banco em memória, sem precisar do Neon)
```

- Painel de demonstração: `http://localhost:3000/?demo`
- Admin: `http://localhost:3000/admin` (defina `ADMIN_PASSWORD` antes de rodar para criar o primeiro usuário)

## Licença

[MIT](LICENSE)
