package main

// Agente do monitor de impressoras.
// Roda no servidor de impressão: pergunta à API quais impressoras ler, lê por SNMP e devolve.
// Não grava nada além de um log pequeno (máx. 1 MB) ao lado do .exe.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
	"unicode/utf16"
)

const versao = "1.1.0"
const nomeTarefa = "MonitorImpressoras"

type ConfigLocal struct {
	API        string `json:"api"`        // https://seu-projeto.vercel.app
	Token      string `json:"token"`      // AGENT_TOKEN da Vercel
	Comunidade string `json:"comunidade"` // comunidade SNMP (padrão: public)
	Proxy      string `json:"proxy"`      // opcional: http://proxy:porta
	Paralelo   int    `json:"paralelo"`   // impressoras lidas ao mesmo tempo (padrão 8)
}

var (
	pasta  string
	cfgLoc ConfigLocal
	cli    *http.Client
)

func main() {
	runtime.GOMAXPROCS(2)
	exe, _ := os.Executable()
	pasta = filepath.Dir(exe)

	cmd := ""
	if len(os.Args) > 1 {
		cmd = strings.ToLower(os.Args[1])
	}
	switch cmd {
	case "instalar":
		sair(instalar())
		return
	case "desinstalar":
		sair(desinstalar())
		return
	case "status":
		out, err := exec.Command("schtasks", "/Query", "/TN", nomeTarefa, "/V", "/FO", "LIST").CombinedOutput()
		fmt.Println(string(out))
		sair(err)
		return
	case "ajuda", "-h", "--help", "/?":
		ajuda()
		return
	}

	if err := carregarConfig(); err != nil {
		sair(err)
		return
	}

	switch cmd {
	case "teste": // agente.exe teste 192.168.0.21  -> mostra o que leu, não envia
		if len(os.Args) < 3 {
			sair(errors.New("uso: agente.exe teste <IP>"))
			return
		}
		remota, err := buscarConfig()
		if err != nil {
			fmt.Println("Aviso: não consegui buscar a config da API (", err, "). Uso os OIDs padrão.")
			remota = configPadrao()
		}
		r := lerImpressora(Impressora{ID: 0, IP: os.Args[2]}, remota, cfgLoc.Comunidade)
		b, _ := json.MarshalIndent(r, "", "  ")
		fmt.Println(string(b))
	case "uma-vez": // um ciclo completo com envio, mostrando o resumo
		iniciarLog(true)
		sair(ciclo())
	case "", "rodar":
		iniciarLog(cmd == "")
		log.Printf("Agente %s iniciado. API: %s", versao, cfgLoc.API)
		pausado := false
		for {
			// Fora do horário de monitoramento não lê nem chama a API (o banco gratuito descansa).
			// A primeira volta sempre roda, para aprender o horário configurado no painel.
			if ultimaConfig != nil && !ultimaConfig.Janela.Dentro(time.Now()) {
				if !pausado {
					log.Printf("fora do horário de monitoramento; pausado")
					pausado = true
				}
				time.Sleep(time.Minute)
				continue
			}
			if pausado {
				log.Printf("dentro do horário; retomando")
				pausado = false
			}
			ini := time.Now()
			intervalo := 120
			if err := protegido(ciclo); err != nil {
				log.Printf("ERRO no ciclo: %v", err)
			}
			if ultimaConfig != nil && ultimaConfig.IntervaloSeg >= 30 {
				intervalo = ultimaConfig.IntervaloSeg
			}
			time.Sleep(time.Until(ini.Add(time.Duration(intervalo) * time.Second)))
		}
	default:
		ajuda()
	}
}

func ajuda() {
	fmt.Print(`Agente do monitor de impressoras ` + versao + `

  agente.exe teste <IP>    lê uma impressora e mostra o resultado (não envia)
  agente.exe uma-vez       faz um ciclo completo e envia para a API
  agente.exe instalar      instala para iniciar com o Windows (como SYSTEM) e já inicia
  agente.exe desinstalar   para e remove
  agente.exe status        mostra a situação da tarefa
  agente.exe               roda em primeiro plano (Ctrl+C para parar)

Configuração: agente.json na mesma pasta.
`)
}

func sair(err error) {
	if err != nil {
		fmt.Println("ERRO:", err)
		os.Exit(1)
	}
}

func protegido(f func() error) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("pânico: %v", r)
		}
	}()
	return f()
}

func carregarConfig() error {
	b, err := os.ReadFile(filepath.Join(pasta, "agente.json"))
	if err != nil {
		return fmt.Errorf("não achei agente.json na pasta %s", pasta)
	}
	if err := json.Unmarshal(b, &cfgLoc); err != nil {
		return fmt.Errorf("agente.json inválido: %v", err)
	}
	cfgLoc.API = strings.TrimRight(strings.TrimSpace(cfgLoc.API), "/")
	if cfgLoc.API == "" || cfgLoc.Token == "" {
		return errors.New("preencha api e token no agente.json")
	}
	if cfgLoc.Comunidade == "" {
		cfgLoc.Comunidade = "public"
	}
	if cfgLoc.Paralelo <= 0 {
		cfgLoc.Paralelo = 8
	}
	tr := http.DefaultTransport.(*http.Transport).Clone()
	if cfgLoc.Proxy != "" {
		u, err := url.Parse(cfgLoc.Proxy)
		if err != nil {
			return fmt.Errorf("proxy inválido: %v", err)
		}
		tr.Proxy = http.ProxyURL(u)
	}
	cli = &http.Client{Timeout: 30 * time.Second, Transport: tr}
	return nil
}

// ---------- log pequeno (gira em 1 MB) ----------

type logLimitado struct {
	caminho string
	console bool
}

func (l *logLimitado) Write(p []byte) (int, error) {
	if l.console {
		os.Stdout.Write(p)
	}
	if st, err := os.Stat(l.caminho); err == nil && st.Size() > 1<<20 {
		os.Rename(l.caminho, l.caminho+".1")
	}
	f, err := os.OpenFile(l.caminho, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0644)
	if err != nil {
		return len(p), nil
	}
	defer f.Close()
	return f.Write(p)
}

func iniciarLog(console bool) {
	log.SetFlags(log.Ldate | log.Ltime)
	log.SetOutput(&logLimitado{caminho: filepath.Join(pasta, "agente.log"), console: console})
}

// ---------- conversa com a API ----------

var ultimaConfig *ConfigRemota

func requisicao(metodo, caminho string, corpo any) ([]byte, error) {
	var rd io.Reader
	if corpo != nil {
		b, _ := json.Marshal(corpo)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(metodo, cfgLoc.API+caminho, rd)
	req.Header.Set("Authorization", "Bearer "+cfgLoc.Token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "agente-impressoras/"+versao)
	resp, err := cli.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode == 401 {
		return nil, errors.New("token recusado pela API (confira o token no agente.json)")
	}
	if resp.StatusCode >= 300 {
		return nil, fmt.Errorf("API respondeu %d: %s", resp.StatusCode, strings.TrimSpace(string(b)))
	}
	return b, nil
}

func buscarConfig() (*ConfigRemota, error) {
	b, err := requisicao("GET", "/api/agent/config", nil)
	if err != nil {
		return nil, err
	}
	var c ConfigRemota
	if err := json.Unmarshal(b, &c); err != nil {
		return nil, fmt.Errorf("config inválida: %v", err)
	}
	return &c, nil
}

func configPadrao() *ConfigRemota {
	return &ConfigRemota{
		OIDs: map[string]string{
			"nome": "1.3.6.1.2.1.1.5.0", "local": "1.3.6.1.2.1.1.6.0", "modelo": "1.3.6.1.2.1.25.3.2.1.3.1",
			"serial": "1.3.6.1.4.1.253.8.53.3.2.1.3.1", "total": "1.3.6.1.2.1.43.10.2.1.4.1.1",
			"erros": "1.3.6.1.2.1.25.3.5.1.2.1", "status": "1.3.6.1.2.1.25.3.5.1.1.1",
		},
		Tabelas: map[string]string{"suprimentos": "1.3.6.1.2.1.43.11.1.1", "avisos": "1.3.6.1.2.1.43.18.1.1.8"},
	}
}

func ciclo() error {
	ini := time.Now()
	c, err := buscarConfig()
	if err != nil {
		return fmt.Errorf("buscar lista de impressoras: %w", err)
	}
	ultimaConfig = c
	res := lerTodas(c, cfgLoc.Comunidade, cfgLoc.Paralelo)
	host, _ := os.Hostname()
	on := 0
	for _, r := range res {
		if r.Online {
			on++
		}
	}
	_, err = requisicao("POST", "/api/agent/report", map[string]any{
		"versao": versao, "host": host, "ciclo_ms": time.Since(ini).Milliseconds(), "resultados": res,
	})
	if err != nil {
		return fmt.Errorf("enviar leitura: %w", err)
	}
	log.Printf("ciclo ok: %d impressoras, %d online, %d sem resposta, %.1fs", len(res), on, len(res)-on, time.Since(ini).Seconds())
	return nil
}

// ---------- instalação (Agendador de Tarefas do Windows) ----------
// Usa uma tarefa que inicia com o Windows como SYSTEM, com prioridade baixa,
// sem limite de tempo e reiniciando sozinha se cair.

func instalar() error {
	if runtime.GOOS != "windows" {
		return errors.New("instalar só funciona no Windows")
	}
	if err := carregarConfig(); err != nil {
		return err
	}
	exe := filepath.Join(pasta, filepath.Base(os.Args[0]))
	if p, err := os.Executable(); err == nil {
		exe = p
	}
	xml := `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Monitor de impressoras: lê as impressoras por SNMP e envia para o painel.</Description></RegistrationInfo>
  <Triggers><BootTrigger><Enabled>true</Enabled><Delay>PT1M</Delay></BootTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>S-1-5-18</UserId><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
  </Settings>
  <Actions Context="Author"><Exec><Command>` + escXML(exe) + `</Command><Arguments>rodar</Arguments><WorkingDirectory>` + escXML(pasta) + `</WorkingDirectory></Exec></Actions>
</Task>`
	tmp := filepath.Join(os.TempDir(), "monitor-impressoras-tarefa.xml")
	if err := os.WriteFile(tmp, utf16le(xml), 0600); err != nil {
		return err
	}
	defer os.Remove(tmp)
	if out, err := exec.Command("schtasks", "/Create", "/TN", nomeTarefa, "/XML", tmp, "/F").CombinedOutput(); err != nil {
		return fmt.Errorf("schtasks: %v\n%s\n(abra o CMD como Administrador)", err, out)
	}
	exec.Command("schtasks", "/End", "/TN", nomeTarefa).Run()
	if out, err := exec.Command("schtasks", "/Run", "/TN", nomeTarefa).CombinedOutput(); err != nil {
		return fmt.Errorf("instalado, mas não iniciou: %v\n%s", err, out)
	}
	fmt.Println("Instalado e iniciado. Ele sobe sozinho quando o servidor reiniciar.")
	fmt.Println("Log em:", filepath.Join(pasta, "agente.log"))
	return nil
}

func desinstalar() error {
	exec.Command("schtasks", "/End", "/TN", nomeTarefa).Run()
	if out, err := exec.Command("schtasks", "/Delete", "/TN", nomeTarefa, "/F").CombinedOutput(); err != nil {
		return fmt.Errorf("%v\n%s", err, out)
	}
	fmt.Println("Removido.")
	return nil
}

func escXML(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(s)
}

func utf16le(s string) []byte {
	u := utf16.Encode([]rune(s))
	b := []byte{0xFF, 0xFE}
	for _, x := range u {
		b = append(b, byte(x), byte(x>>8))
	}
	return b
}
