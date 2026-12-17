package main

import (
	"testing"
	"time"
)

func TestJanela(t *testing.T) {
	j := &Janela{Dias: []int{1, 2, 3, 4, 5}, Ini: 7, Fim: 19, UTCOffset: -3}
	brt := time.FixedZone("x", -3*3600)
	casos := map[string]bool{
		"2026-12-16 06:59": false, "2026-12-16 07:00": true, "2026-12-16 18:59": true,
		"2026-12-16 19:00": false, "2026-12-19 10:00": false, "2026-12-21 10:00": true,
	}
	for s, quer := range casos {
		tm, _ := time.ParseInLocation("2006-01-02 15:04", s, brt)
		if j.Dentro(tm.UTC()) != quer {
			t.Errorf("%s: quer %v", s, quer)
		}
	}
	var nada *Janela
	if !nada.Dentro(time.Now()) {
		t.Error("nil deve ser sempre dentro")
	}
}
