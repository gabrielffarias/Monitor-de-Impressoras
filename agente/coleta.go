package main

import (
	"sort"
	"strings"
	"sync"
	"time"
)

type Impressora struct {
	ID int    `json:"id"`
	IP string `json:"ip"`
}

type ConfigRemota struct {
	IntervaloSeg int               `json:"intervalo_seg"`
	Janela       *Janela           `json:"janela"`
	OIDs         map[string]string `json:"oids"`
	Tabelas      map[string]string `json:"tabelas"`
	Impressoras  []Impressora      `json:"impressoras"`
}

type Suprimento struct {
	Idx    string `json:"idx"`
	Descr  string `json:"descr"`
	Tipo   string `json:"tipo"`
	Classe string `json:"classe"`
	Max    string `json:"max"`
	Nivel  string `json:"nivel"`
}

type Resultado struct {
	ID          int               `json:"id"`
	IP          string            `json:"ip"`
	Online      bool              `json:"online"`
	VersaoSNMP  string            `json:"versao_snmp,omitempty"`
	Valores     map[string]string `json:"valores,omitempty"`
	Suprimentos []Suprimento      `json:"suprimentos,omitempty"`
	Avisos      []string          `json:"avisos,omitempty"`
	Erro        string            `json:"erro,omitempty"`
	MS          int64             `json:"ms"`
}

// Guarda, por IP, a versão SNMP que respondeu da última vez (só na memória).
var (
	versaoOK   = map[string]int{}
	versaoLock sync.Mutex
)

func lerImpressora(p Impressora, cfg *ConfigRemota, comunidade string) (res Resultado) {
	ini := time.Now()
	res = Resultado{ID: p.ID, IP: p.IP}
	defer func() { res.MS = time.Since(ini).Milliseconds() }()

	chaves := make([]string, 0, len(cfg.OIDs))
	for k := range cfg.OIDs {
		chaves = append(chaves, k)
	}
	sort.Strings(chaves)
	oids := make([]string, len(chaves))
	for i, k := range chaves {
		oids[i] = strings.Trim(strings.TrimSpace(cfg.OIDs[k]), ".")
	}

	versaoLock.Lock()
	pref, conhecida := versaoOK[p.IP]
	versaoLock.Unlock()
	ordem := []int{1, 0} // tenta v2c, depois v1
	if conhecida && pref == 0 {
		ordem = []int{0, 1}
	}

	var s *SNMP
	var vals map[string]Varbind
	var err error
	for _, v := range ordem {
		s = &SNMP{Alvo: p.IP, Comunidade: comunidade, Versao: v, Timeout: 2 * time.Second, Tentativas: 1}
		vals, err = s.Get(oids)
		if err == nil {
			versaoLock.Lock()
			versaoOK[p.IP] = v
			versaoLock.Unlock()
			break
		}
	}
	if err != nil {
		res.Erro = err.Error()
		return res
	}
	res.Online = true
	res.VersaoSNMP = map[int]string{0: "v1", 1: "v2c"}[s.Versao]
	res.Valores = map[string]string{}
	for i, k := range chaves {
		if vb, ok := vals[oids[i]]; ok && vb.Existe() && vb.Valor != "" {
			res.Valores[k] = vb.Valor
		}
	}

	// Suprimentos: tabela padrão prtMarkerSuppliesTable (coluna.dispositivo.índice)
	if base := cfg.Tabelas["suprimentos"]; base != "" {
		base = strings.Trim(base, ".")
		linhas, _ := s.Walk(base)
		por := map[string]*Suprimento{}
		var ordemIdx []string
		for _, vb := range linhas {
			resto := strings.Split(strings.TrimPrefix(vb.OID, base+"."), ".")
			if len(resto) < 3 {
				continue
			}
			col, idx := resto[0], strings.Join(resto[1:], ".")
			sp, ok := por[idx]
			if !ok {
				sp = &Suprimento{Idx: idx}
				por[idx] = sp
				ordemIdx = append(ordemIdx, idx)
			}
			switch col {
			case "4":
				sp.Classe = vb.Valor
			case "5":
				sp.Tipo = vb.Valor
			case "6":
				sp.Descr = vb.Valor
			case "8":
				sp.Max = vb.Valor
			case "9":
				sp.Nivel = vb.Valor
			}
		}
		for _, idx := range ordemIdx {
			res.Suprimentos = append(res.Suprimentos, *por[idx])
		}
	}

	// Mensagens que aparecem no painel da impressora (atolamento, bandeja vazia...)
	if base := cfg.Tabelas["avisos"]; base != "" {
		linhas, _ := s.Walk(base)
		for _, vb := range linhas {
			if vb.Valor != "" && !strings.HasPrefix(vb.Valor, "hex:") {
				res.Avisos = append(res.Avisos, vb.Valor)
			}
		}
	}
	return res
}

func lerTodas(cfg *ConfigRemota, comunidade string, paralelo int) []Resultado {
	out := make([]Resultado, len(cfg.Impressoras))
	fila := make(chan int)
	var wg sync.WaitGroup
	for w := 0; w < paralelo; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range fila {
				out[i] = lerImpressora(cfg.Impressoras[i], cfg, comunidade)
			}
		}()
	}
	for i := range cfg.Impressoras {
		fila <- i
	}
	close(fila)
	wg.Wait()
	return out
}
