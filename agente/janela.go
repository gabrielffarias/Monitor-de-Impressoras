package main

import "time"

// Janela de monitoramento: dias da semana (0 = domingo) e horas [ini, fim) no fuso do painel.
type Janela struct {
	Dias      []int `json:"dias"`
	Ini       int   `json:"ini"`
	Fim       int   `json:"fim"`
	UTCOffset int   `json:"utc_offset"` // horas; Brasília = -3
}

func (j *Janela) Dentro(t time.Time) bool {
	if j == nil || len(j.Dias) == 0 {
		return true // sem janela configurada: sempre lê
	}
	local := t.In(time.FixedZone("painel", j.UTCOffset*3600))
	dia := int(local.Weekday())
	ok := false
	for _, d := range j.Dias {
		if d == dia {
			ok = true
			break
		}
	}
	h := local.Hour()
	return ok && h >= j.Ini && h < j.Fim
}
