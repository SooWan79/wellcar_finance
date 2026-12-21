// Package ui는 프로그램 화면입니다. 이 PC 안(127.0.0.1)에서만 열리는 작은 웹 서버로
// 브라우저에 화면을 보여 주고, 화면은 1초마다 상태를 받아 그립니다.
//
// 보안: 다른 웹사이트가 이 화면의 기능을 몰래 부르지 못하도록
//   - Host 머리글이 127.0.0.1/localhost일 때만 답하고(DNS 리바인딩 방지)
//   - API는 실행할 때마다 새로 만드는 토큰(X-ENR-Token)과 JSON 요청만 받습니다(CSRF 방지).
package ui

import (
	"context"
	"crypto/rand"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"html/template"
	"io/fs"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

//go:embed web
var webFS embed.FS

// Backend는 화면이 부르는 프로그램 기능입니다.
type Backend interface {
	Status() any
	Do(action string, args map[string]string) (string, error)
}

// Info는 화면 머리에 보여 줄 정보입니다.
type Info struct {
	Role    string // A 또는 B
	Title   string
	Version string
	Guide   []byte // 사용 안내 HTML
}

// Server는 실행 중인 화면 서버입니다.
type Server struct {
	URL   string
	Port  int
	srv   *http.Server
	token string
	info  Info
	b     Backend
	tmpl  *template.Template
}

// Start는 127.0.0.1:port에서 화면을 엽니다. 포트를 다른 프로그램이 쓰면 다음 번호, 그래도 안 되면 남는 번호를 씁니다.
func Start(b Backend, info Info, port int) (*Server, error) {
	tok := make([]byte, 16)
	if _, err := rand.Read(tok); err != nil {
		return nil, err
	}
	s := &Server{token: hex.EncodeToString(tok), info: info, b: b}
	idx, err := webFS.ReadFile("web/index.html")
	if err != nil {
		return nil, err
	}
	s.tmpl, err = template.New("index").Parse(string(idx))
	if err != nil {
		return nil, err
	}
	var ln net.Listener
	for _, p := range []int{port, port + 1, port + 2, port + 3, 0} {
		if p < 0 || p > 65535 {
			continue
		}
		ln, err = net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(p))
		if err == nil {
			break
		}
	}
	if err != nil {
		return nil, err
	}
	s.Port = ln.Addr().(*net.TCPAddr).Port
	s.URL = "http://127.0.0.1:" + strconv.Itoa(s.Port) + "/"

	static, _ := fs.Sub(webFS, "web")
	mux := http.NewServeMux()
	mux.HandleFunc("/", s.index)
	mux.Handle("/static/", http.StripPrefix("/static/", http.FileServer(http.FS(static))))
	mux.HandleFunc("/guide", s.guide)
	mux.HandleFunc("/api/hello", s.hello)
	mux.HandleFunc("/api/status", s.api(s.status))
	mux.HandleFunc("/api/do", s.api(s.do))
	s.srv = &http.Server{Handler: s.guard(mux), ReadHeaderTimeout: 10 * time.Second}
	go func() { _ = s.srv.Serve(ln) }()
	return s, nil
}

// Close는 화면 서버를 닫습니다.
func (s *Server) Close() {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_ = s.srv.Shutdown(ctx)
}

func (s *Server) hostOK(host string) bool {
	p := strconv.Itoa(s.Port)
	return host == "127.0.0.1:"+p || host == "localhost:"+p
}

func (s *Server) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.hostOK(r.Host) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		h := w.Header()
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("X-Frame-Options", "DENY")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) index(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = s.tmpl.Execute(w, map[string]string{
		"Role": s.info.Role, "Token": s.token, "Title": s.info.Title, "Version": s.info.Version,
	})
}

func (s *Server) guide(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	// 안내서는 설치 폴더에서 파일로 바로 열어도 보이게 스타일을 문서 안에 둡니다. 스크립트는 없으므로 막아 둡니다.
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
	_, _ = w.Write(s.info.Guide)
}

func (s *Server) hello(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"app": "enet-remote", "role": s.info.Role, "version": s.info.Version})
}

func (s *Server) api(f http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-ENR-Token") != s.token {
			writeJSON(w, http.StatusForbidden, map[string]any{"ok": false, "error": "화면을 새로 고치세요(토큰이 다름)"})
			return
		}
		f(w, r)
	}
}

func (s *Server) status(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.b.Status())
}

func (s *Server) do(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "POST JSON만 받습니다"})
		return
	}
	var req struct {
		Action string            `json:"action"`
		Args   map[string]string `json:"args"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "요청 형식 오류"})
		return
	}
	if req.Args == nil {
		req.Args = map[string]string{}
	}
	msg, err := s.b.Do(req.Action, req.Args)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "msg": msg})
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

// Probe는 port에서 같은 역할의 이 프로그램이 이미 돌고 있는지 확인합니다(두 번 실행 방지).
func Probe(port int, role string) (string, bool) {
	c := http.Client{Timeout: time.Second}
	url := "http://127.0.0.1:" + strconv.Itoa(port) + "/"
	resp, err := c.Get(url + "api/hello")
	if err != nil {
		return "", false
	}
	defer resp.Body.Close()
	var v map[string]string
	if err := json.NewDecoder(resp.Body).Decode(&v); err != nil {
		return "", false
	}
	return url, v["app"] == "enet-remote" && v["role"] == role
}

// ErrUnknownAction은 화면이 모르는 기능을 불렀을 때입니다.
var ErrUnknownAction = errors.New("알 수 없는 기능입니다")
