// friday-tailnet: Tailscale inside Friday, for a computer without Tailscale installed (spec 19).
//
// It joins the person's own tailnet as a node of its own ("friday-<host>"), in userspace (tsnet: no system VPN, no admin rights, no
// kernel extension), signed in with the person's own Tailscale login in their browser. Friday starts it, talks to it over a
// loopback control port that needs the key it printed, and it stops when Friday does (its stdin closes).
//
//	GET  /status        the tailnet, as `tailscale status --json` prints it (ipnstate.Status), so Friday reads both the same way
//	POST /login         start an interactive login; /status then carries AuthURL for the browser
//	POST /logout        sign this node out (its state stays on disk otherwise, so it comes back signed in)
//	POST /expose {port} let the tailnet reach Friday's device listener on this port (TLS end to end: Friday's own certificate)
//	POST /probe {addr, ms} whether something answers at addr ("100.x.y.z:port") over the tailnet
//	POST /forward {addr} a loopback port that reaches addr ("100.x.y.z:port") over the tailnet, for Friday to dial
//	POST /expose-udp {port} let the tailnet's datagrams to this port reach Friday's on 127.0.0.1 (nearby's "who" and "offer")
//	POST /forward-udp {addr} a loopback UDP port whose datagrams reach addr over the tailnet, and whose replies come back
//
// Tailscale's client is BSD-3-Clause; this file is Friday's (MIT).
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"strconv"
	"sync"
	"time"

	"tailscale.com/tsnet"
)

type helper struct {
	srv         *tsnet.Server
	key         string
	mu          sync.Mutex
	exposed     map[int]net.Listener
	forwards    map[string]int
	exposedUDP  map[int]net.PacketConn
	forwardsUDP map[string]int
}

// udpIdle: a relayed conversation's sockets go after this long with nothing said.
const udpIdle = 2 * time.Minute

// relayBack copies replies from c to send until c has been quiet for udpIdle, then closes it and calls gone.
func relayBack(c net.Conn, send func([]byte), gone func()) {
	defer func() { _ = c.Close(); gone() }()
	buf := make([]byte, 8192)
	for {
		_ = c.SetReadDeadline(time.Now().Add(udpIdle))
		n, err := c.Read(buf)
		if err != nil {
			return
		}
		send(append([]byte(nil), buf[:n]...))
	}
}

// exposeUDP: datagrams from the tailnet to :port go to Friday's 127.0.0.1:port, one local socket per sender, its replies sent back.
func (h *helper) exposeUDP(port int) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, ok := h.exposedUDP[port]; ok {
		return nil
	}
	ip4, _ := h.srv.TailscaleIPs()
	if !ip4.IsValid() {
		return fmt.Errorf("not on the tailnet yet")
	}
	pc, err := h.srv.ListenPacket("udp4", net.JoinHostPort(ip4.String(), strconv.Itoa(port)))
	if err != nil {
		return err
	}
	h.exposedUDP[port] = pc
	go func() {
		var mu sync.Mutex
		peers := map[string]net.Conn{}
		buf := make([]byte, 8192)
		for {
			n, from, err := pc.ReadFrom(buf)
			if err != nil {
				return
			}
			key := from.String()
			mu.Lock()
			up, ok := peers[key]
			if !ok {
				up, err = net.Dial("udp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
				if err != nil {
					mu.Unlock()
					continue
				}
				peers[key] = up
				go relayBack(up, func(b []byte) { _, _ = pc.WriteTo(b, from) }, func() { mu.Lock(); delete(peers, key); mu.Unlock() })
			}
			mu.Unlock()
			_, _ = up.Write(buf[:n])
		}
	}()
	return nil
}

// forwardUDP: a loopback UDP port whose datagrams reach addr over the tailnet, one tailnet socket per local sender, replies sent back.
func (h *helper) forwardUDP(addr string) (int, error) {
	if err := onTailnet(addr); err != nil {
		return 0, err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if p, ok := h.forwardsUDP[addr]; ok {
		return p, nil
	}
	ln, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		return 0, err
	}
	port := ln.LocalAddr().(*net.UDPAddr).Port
	h.forwardsUDP[addr] = port
	go func() {
		var mu sync.Mutex
		senders := map[string]net.Conn{}
		buf := make([]byte, 8192)
		for {
			n, from, err := ln.ReadFromUDP(buf)
			if err != nil {
				return
			}
			key := from.String()
			mu.Lock()
			up, ok := senders[key]
			if !ok {
				ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
				up, err = h.srv.Dial(ctx, "udp", addr)
				cancel()
				if err != nil {
					mu.Unlock()
					continue
				}
				senders[key] = up
				go relayBack(up, func(b []byte) { _, _ = ln.WriteToUDP(b, from) }, func() { mu.Lock(); delete(senders, key); mu.Unlock() })
			}
			mu.Unlock()
			_, _ = up.Write(buf[:n])
		}
	}()
	return port, nil
}

func pipe(a, b net.Conn) {
	done := make(chan struct{}, 2)
	cp := func(x, y net.Conn) {
		_, _ = io.Copy(x, y)
		if c, ok := x.(interface{ CloseWrite() error }); ok {
			_ = c.CloseWrite()
		}
		done <- struct{}{}
	}
	go cp(a, b)
	go cp(b, a)
	<-done
	<-done
	_ = a.Close()
	_ = b.Close()
}

// expose: connections from the tailnet to :port go to Friday's listener on 127.0.0.1:port.
func (h *helper) expose(port int) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, ok := h.exposed[port]; ok {
		return nil
	}
	ln, err := h.srv.Listen("tcp", ":"+strconv.Itoa(port))
	if err != nil {
		return err
	}
	h.exposed[port] = ln
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				up, err := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), 5*time.Second)
				if err != nil {
					_ = c.Close()
					return
				}
				pipe(c, up)
			}()
		}
	}()
	return nil
}

// onTailnet: only tailnet addresses and MagicDNS names, never a way to reach anything else through this node.
func onTailnet(addr string) error {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return err
	}
	if ip := net.ParseIP(host); ip != nil {
		if !(ip.To4() != nil && ip.To4()[0] == 100 && ip.To4()[1]&0xc0 == 64) && !(len(ip) == 16 && ip[0] == 0xfd && ip[1] == 0x7a && ip[2] == 0x11 && ip[3] == 0x5c) {
			return fmt.Errorf("not a tailnet address")
		}
	}
	return nil
}

// probe: whether something answers at addr over the tailnet, within ms.
func (h *helper) probe(addr string, ms int) (bool, error) {
	if err := onTailnet(addr); err != nil {
		return false, err
	}
	if ms <= 0 || ms > 10000 {
		ms = 3000
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(ms)*time.Millisecond)
	defer cancel()
	c, err := h.srv.Dial(ctx, "tcp", addr)
	if err != nil {
		return false, nil
	}
	_ = c.Close()
	return true, nil
}

// forward: a loopback port that reaches addr over the tailnet, one per address, kept while the helper runs.
func (h *helper) forward(addr string) (int, error) {
	if err := onTailnet(addr); err != nil {
		return 0, err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if p, ok := h.forwards[addr]; ok {
		return p, nil
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	port := ln.Addr().(*net.TCPAddr).Port
	h.forwards[addr] = port
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
				defer cancel()
				up, err := h.srv.Dial(ctx, "tcp", addr)
				if err != nil {
					_ = c.Close()
					return
				}
				pipe(c, up)
			}()
		}
	}()
	return port, nil
}

func (h *helper) serve(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("x-friday-tailnet-key") != h.key {
		http.Error(w, "no", http.StatusForbidden)
		return
	}
	reply := func(v any, err error) {
		w.Header().Set("content-type", "application/json")
		if err != nil {
			w.WriteHeader(http.StatusBadGateway)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
			return
		}
		_ = json.NewEncoder(w).Encode(v)
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	lc, err := h.srv.LocalClient()
	if err != nil {
		reply(nil, err)
		return
	}
	var body struct {
		Port int    `json:"port"`
		Addr string `json:"addr"`
		Ms   int    `json:"ms"`
	}
	if r.Method == http.MethodPost {
		_ = json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body)
	}
	switch {
	case r.Method == http.MethodGet && r.URL.Path == "/status":
		st, err := lc.Status(ctx)
		reply(st, err)
	case r.Method == http.MethodPost && r.URL.Path == "/login":
		reply(map[string]bool{"ok": true}, lc.StartLoginInteractive(ctx))
	case r.Method == http.MethodPost && r.URL.Path == "/logout":
		reply(map[string]bool{"ok": true}, lc.Logout(ctx))
	case r.Method == http.MethodPost && r.URL.Path == "/expose":
		if body.Port <= 0 || body.Port > 65535 {
			reply(nil, fmt.Errorf("bad port"))
			return
		}
		reply(map[string]bool{"ok": true}, h.expose(body.Port))
	case r.Method == http.MethodPost && r.URL.Path == "/probe":
		ok, err := h.probe(body.Addr, body.Ms)
		reply(map[string]bool{"ok": ok}, err)
	case r.Method == http.MethodPost && r.URL.Path == "/expose-udp":
		if body.Port <= 0 || body.Port > 65535 {
			reply(nil, fmt.Errorf("bad port"))
			return
		}
		reply(map[string]bool{"ok": true}, h.exposeUDP(body.Port))
	case r.Method == http.MethodPost && r.URL.Path == "/forward-udp":
		p, err := h.forwardUDP(body.Addr)
		reply(map[string]int{"port": p}, err)
	case r.Method == http.MethodPost && r.URL.Path == "/forward":
		p, err := h.forward(body.Addr)
		reply(map[string]int{"port": p}, err)
	default:
		http.NotFound(w, r)
	}
}

func main() {
	dir := flag.String("dir", "", "where this node keeps its state")
	name := flag.String("hostname", "", "its name on the tailnet")
	verbose := flag.Bool("v", false, "Tailscale's own log on stderr")
	flag.Parse()
	if *dir == "" || *name == "" {
		fmt.Fprintln(os.Stderr, "usage: friday-tailnet -dir <dir> -hostname <name>")
		os.Exit(2)
	}
	_ = os.MkdirAll(*dir, 0o700)
	b := make([]byte, 24)
	_, _ = rand.Read(b)
	h := &helper{key: hex.EncodeToString(b), exposed: map[int]net.Listener{}, forwards: map[string]int{}, exposedUDP: map[int]net.PacketConn{}, forwardsUDP: map[string]int{}}
	quiet := func(string, ...any) {}
	logf := quiet
	if *verbose {
		logf = log.Printf
	}
	h.srv = &tsnet.Server{Dir: *dir, Hostname: *name, Logf: logf, UserLogf: quiet}
	if err := h.srv.Start(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	// The one line Friday reads: where to ask, and the key to ask with.
	out, _ := json.Marshal(map[string]any{"control": ln.Addr().String(), "key": h.key})
	fmt.Println(string(out))
	go func() { _ = http.Serve(ln, http.HandlerFunc(h.serve)) }()
	// Friday gone (its end of stdin closed): this goes too, never left running on its own.
	_, _ = io.Copy(io.Discard, os.Stdin)
	_ = h.srv.Close()
}
