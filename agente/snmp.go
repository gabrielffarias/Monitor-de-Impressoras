package main

// Cliente SNMP v1/v2c mínimo, só com a biblioteca padrão do Go.
// Faz GET (vários OIDs num pacote), GETNEXT (v1) e GETBULK (v2c) para percorrer tabelas.

import (
	"bytes"
	"encoding/hex"
	"errors"
	"fmt"
	"math/rand"
	"net"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	tagInt      = 0x02
	tagOctet    = 0x04
	tagNull     = 0x05
	tagOID      = 0x06
	tagSeq      = 0x30
	tagIPAddr   = 0x40
	tagCounter  = 0x41
	tagGauge    = 0x42
	tagTicks    = 0x43
	tagOpaque   = 0x44
	tagCounter6 = 0x46
	tagNoObj    = 0x80
	tagNoInst   = 0x81
	tagEndMib   = 0x82

	pduGet     = 0xA0
	pduGetNext = 0xA1
	pduResp    = 0xA2
	pduBulk    = 0xA5
)

var errTimeout = errors.New("sem resposta (timeout)")

type Varbind struct {
	OID   string
	Tag   byte
	Valor string // texto; binário vira "hex:..."
}

func (v Varbind) Existe() bool {
	return v.Tag != tagNoObj && v.Tag != tagNoInst && v.Tag != tagEndMib && v.Tag != tagNull
}

type SNMP struct {
	Alvo       string
	Comunidade string
	Versao     int // 0 = v1, 1 = v2c
	Timeout    time.Duration
	Tentativas int
}

// ---------- codificação BER ----------

func berLen(n int) []byte {
	if n < 128 {
		return []byte{byte(n)}
	}
	var b []byte
	for n > 0 {
		b = append([]byte{byte(n & 0xff)}, b...)
		n >>= 8
	}
	return append([]byte{0x80 | byte(len(b))}, b...)
}

func tlv(tag byte, conteudo []byte) []byte {
	out := []byte{tag}
	out = append(out, berLen(len(conteudo))...)
	return append(out, conteudo...)
}

func encInt(v int64) []byte {
	var b []byte
	for {
		b = append([]byte{byte(v & 0xff)}, b...)
		v >>= 8
		if (v == 0 && b[0]&0x80 == 0) || (v == -1 && b[0]&0x80 != 0) {
			break
		}
	}
	return tlv(tagInt, b)
}

func encOID(oid string) ([]byte, error) {
	partes := strings.Split(strings.Trim(strings.TrimSpace(oid), "."), ".")
	if len(partes) < 2 {
		return nil, fmt.Errorf("OID inválido: %q", oid)
	}
	nums := make([]uint64, len(partes))
	for i, p := range partes {
		n, err := strconv.ParseUint(p, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("OID inválido: %q", oid)
		}
		nums[i] = n
	}
	b := []byte{byte(nums[0]*40 + nums[1])}
	for _, n := range nums[2:] {
		var t []byte
		t = append(t, byte(n&0x7f))
		n >>= 7
		for n > 0 {
			t = append([]byte{byte(n&0x7f) | 0x80}, t...)
			n >>= 7
		}
		b = append(b, t...)
	}
	return tlv(tagOID, b), nil
}

func montar(versao int, comunidade string, tipo byte, reqID int32, a, b int, oids []string) ([]byte, error) {
	var vbs []byte
	for _, o := range oids {
		eo, err := encOID(o)
		if err != nil {
			return nil, err
		}
		vbs = append(vbs, tlv(tagSeq, append(eo, tagNull, 0))...)
	}
	pdu := append(encInt(int64(reqID)), encInt(int64(a))...)
	pdu = append(pdu, encInt(int64(b))...)
	pdu = append(pdu, tlv(tagSeq, vbs)...)
	msg := append(encInt(int64(versao)), tlv(tagOctet, []byte(comunidade))...)
	msg = append(msg, tlv(tipo, pdu)...)
	return tlv(tagSeq, msg), nil
}

// ---------- decodificação BER ----------

type leitor struct {
	b []byte
	p int
}

func (l *leitor) prox() (byte, []byte, error) {
	if l.p+2 > len(l.b) {
		return 0, nil, errors.New("resposta truncada")
	}
	tag := l.b[l.p]
	l.p++
	n := int(l.b[l.p])
	l.p++
	if n&0x80 != 0 {
		k := n & 0x7f
		if k == 0 || k > 4 || l.p+k > len(l.b) {
			return 0, nil, errors.New("tamanho inválido")
		}
		n = 0
		for i := 0; i < k; i++ {
			n = n<<8 | int(l.b[l.p])
			l.p++
		}
	}
	if n < 0 || l.p+n > len(l.b) {
		return 0, nil, errors.New("resposta truncada")
	}
	c := l.b[l.p : l.p+n]
	l.p += n
	return tag, c, nil
}

func decInt(b []byte) int64 {
	var v int64
	for i, x := range b {
		if i == 0 && x&0x80 != 0 {
			v = -1
		}
		v = v<<8 | int64(x)
	}
	return v
}

func decUint(b []byte) uint64 {
	var v uint64
	for _, x := range b {
		v = v<<8 | uint64(x)
	}
	return v
}

func decOID(b []byte) string {
	if len(b) == 0 {
		return ""
	}
	partes := []string{strconv.Itoa(int(b[0]) / 40), strconv.Itoa(int(b[0]) % 40)}
	var n uint64
	for _, x := range b[1:] {
		n = n<<7 | uint64(x&0x7f)
		if x&0x80 == 0 {
			partes = append(partes, strconv.FormatUint(n, 10))
			n = 0
		}
	}
	return strings.Join(partes, ".")
}

func textoOuHex(b []byte) string {
	t := bytes.TrimRight(b, "\x00")
	if len(t) > 0 && utf8.Valid(t) {
		ok := true
		for _, r := range string(t) {
			if r < 0x20 && r != '\t' && r != '\r' && r != '\n' {
				ok = false
				break
			}
		}
		if ok {
			return strings.TrimSpace(string(t))
		}
	}
	return "hex:" + hex.EncodeToString(b)
}

func valorDe(tag byte, c []byte) string {
	switch tag {
	case tagInt:
		return strconv.FormatInt(decInt(c), 10)
	case tagCounter, tagGauge, tagTicks, tagCounter6:
		return strconv.FormatUint(decUint(c), 10)
	case tagOctet, tagOpaque:
		return textoOuHex(c)
	case tagOID:
		return decOID(c)
	case tagIPAddr:
		if len(c) == 4 {
			return net.IP(c).String()
		}
	}
	return ""
}

type resposta struct {
	reqID    int32
	erro     int
	erroIdx  int
	varbinds []Varbind
}

func ler(b []byte) (*resposta, error) {
	l := &leitor{b: b}
	tag, msg, err := l.prox()
	if err != nil || tag != tagSeq {
		return nil, errors.New("pacote inválido")
	}
	m := &leitor{b: msg}
	if _, _, err = m.prox(); err != nil { // versão
		return nil, err
	}
	if _, _, err = m.prox(); err != nil { // comunidade
		return nil, err
	}
	tag, pdu, err := m.prox()
	if err != nil || tag != pduResp {
		return nil, errors.New("não é uma resposta SNMP")
	}
	p := &leitor{b: pdu}
	r := &resposta{}
	_, x, err := p.prox()
	if err != nil {
		return nil, err
	}
	r.reqID = int32(decInt(x))
	if _, x, err = p.prox(); err != nil {
		return nil, err
	}
	r.erro = int(decInt(x))
	if _, x, err = p.prox(); err != nil {
		return nil, err
	}
	r.erroIdx = int(decInt(x))
	_, lista, err := p.prox()
	if err != nil {
		return nil, err
	}
	vl := &leitor{b: lista}
	for vl.p < len(lista) {
		_, vb, err := vl.prox()
		if err != nil {
			return nil, err
		}
		il := &leitor{b: vb}
		t1, o, err := il.prox()
		if err != nil || t1 != tagOID {
			return nil, errors.New("varbind inválido")
		}
		t2, v, err := il.prox()
		if err != nil {
			return nil, err
		}
		r.varbinds = append(r.varbinds, Varbind{OID: decOID(o), Tag: t2, Valor: valorDe(t2, v)})
	}
	return r, nil
}

// ---------- envio ----------

func (s *SNMP) pedir(tipo byte, a, b int, oids []string) (*resposta, error) {
	reqID := rand.Int31()
	pkt, err := montar(s.Versao, s.Comunidade, tipo, reqID, a, b, oids)
	if err != nil {
		return nil, err
	}
	conn, err := net.Dial("udp", net.JoinHostPort(s.Alvo, "161"))
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	buf := make([]byte, 65535)
	for t := 0; t <= s.Tentativas; t++ {
		if _, err = conn.Write(pkt); err != nil {
			return nil, err
		}
		prazo := time.Now().Add(s.Timeout)
		for {
			conn.SetReadDeadline(prazo)
			n, err := conn.Read(buf)
			if err != nil {
				break // timeout: tenta de novo
			}
			r, err := ler(buf[:n])
			if err != nil || r.reqID != reqID {
				continue // pacote velho ou lixo
			}
			return r, nil
		}
	}
	return nil, errTimeout
}

// Get lê vários OIDs de uma vez. No v1, um OID inexistente derruba o pacote inteiro,
// então ele é retirado e o pedido repetido com o resto.
func (s *SNMP) Get(oids []string) (map[string]Varbind, error) {
	out := map[string]Varbind{}
	restantes := append([]string(nil), oids...)
	for tent := 0; len(restantes) > 0 && tent < len(oids)+1; tent++ {
		r, err := s.pedir(pduGet, 0, 0, restantes)
		if err != nil {
			return out, err
		}
		if r.erro == 2 && r.erroIdx >= 1 && r.erroIdx <= len(restantes) { // noSuchName (v1)
			restantes = append(restantes[:r.erroIdx-1], restantes[r.erroIdx:]...)
			continue
		}
		if r.erro == 1 && len(restantes) > 1 { // tooBig: divide ao meio
			meio := len(restantes) / 2
			a, errA := s.Get(restantes[:meio])
			b, errB := s.Get(restantes[meio:])
			for k, v := range a {
				out[k] = v
			}
			for k, v := range b {
				out[k] = v
			}
			if errA != nil {
				return out, errA
			}
			return out, errB
		}
		if r.erro != 0 {
			return out, fmt.Errorf("erro SNMP %d", r.erro)
		}
		for i, vb := range r.varbinds {
			if i < len(restantes) {
				vb.OID = strings.Trim(restantes[i], ". ")
			}
			out[vb.OID] = vb
		}
		break
	}
	return out, nil
}

// Walk percorre uma tabela inteira abaixo de "base".
func (s *SNMP) Walk(base string) ([]Varbind, error) {
	base = strings.Trim(strings.TrimSpace(base), ".")
	var out []Varbind
	atual := base
	for len(out) < 2000 {
		var r *resposta
		var err error
		if s.Versao == 1 {
			r, err = s.pedir(pduBulk, 0, 25, []string{atual})
		} else {
			r, err = s.pedir(pduGetNext, 0, 0, []string{atual})
		}
		if err != nil {
			return out, err
		}
		if r.erro != 0 || len(r.varbinds) == 0 {
			return out, nil // fim da tabela (noSuchName no v1)
		}
		for _, vb := range r.varbinds {
			if vb.Tag == tagEndMib || !strings.HasPrefix(vb.OID, base+".") {
				return out, nil
			}
			out = append(out, vb)
			atual = vb.OID
		}
	}
	return out, nil
}
