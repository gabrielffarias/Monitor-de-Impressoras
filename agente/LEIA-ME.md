# Agente

Programa pequeno (Go, sem dependências) que roda no **servidor de impressão** — normalmente a única máquina que enxerga as impressoras.

A cada ciclo ele pergunta ao painel quais impressoras ler, lê todas por SNMP (um pedido por impressora, várias ao mesmo tempo) e manda o resultado para a API. Não grava banco nem histórico: só deixa um `agente.log` de no máximo 1 MB na própria pasta.

Requisito: Windows Server 2016+ ou Windows 10/11 (também roda em Linux).

## Instalar

1. Baixe o `agente.exe` em [Releases](../../releases) (procure a versão "Agente") e coloque numa pasta, ex.: `C:\MonitorImpressoras`.
2. Copie `agente.example.json` para a mesma pasta com o nome `agente.json` e preencha:
   - `api`: endereço do seu painel na Vercel
   - `token`: o mesmo valor da variável `AGENT_TOKEN` da Vercel
   - `comunidade`: comunidade SNMP (padrão `public`)
   - `proxy`: só se a rede sair por proxy, ex.: `http://10.0.0.1:8080`
3. Abra o CMD **como Administrador** nessa pasta:

```
agente.exe teste 192.168.0.21   (IP de uma impressora: mostra o que ele leu, não envia)
agente.exe uma-vez              (um ciclo completo, enviando para o painel)
agente.exe instalar             (passa a rodar sozinho, inclusive depois de reiniciar)
```

Ele fica como a tarefa `MonitorImpressoras` no Agendador de Tarefas, rodando como SYSTEM com prioridade baixa (não disputa CPU com a fila de impressão) e reinicia sozinho se cair. O intervalo de leitura e o horário de funcionamento vêm do painel (admin → Configurações).

Outros comandos: `agente.exe status`, `agente.exe desinstalar`.

## Se der erro

- **token recusado**: o `token` do `agente.json` não bate com o `AGENT_TOKEN` da Vercel.
- **timeout / connection** ao buscar a lista: o servidor não está saindo para a internet. Libere o endereço do painel (porta 443) no firewall/proxy.
- **impressora sem resposta**: confira o IP e se o SNMP v1/v2c está ligado com a comunidade configurada.

Depois de mudar o `agente.json`: `agente.exe desinstalar` e `agente.exe instalar`.

## Compilar

```
cd agente
GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o agente.exe .
```

O GitHub Actions faz isso sozinho a cada mudança nesta pasta e publica em Releases.
