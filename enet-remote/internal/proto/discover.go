package proto

import (
	"context"
	"errors"
	"net"
	"os"
	"sort"
	"sync"
	"time"
)

// Vehicle은 식별 요청에 응답한 차량 한 대입니다.
type Vehicle struct {
	IP       string `json:"ip"`
	VIN      string `json:"vin"`
	MAC      string `json:"mac"`
	DiagAddr string `json:"diag_addr"`
	Protocol string `json:"protocol"` // "HSFZ", "DoIP" 또는 "HSFZ+DoIP"
	Local    string `json:"local"`    // 응답을 받은 이 PC의 네트워크 이름
}

// LocalNet은 이 PC의 IPv4 네트워크 하나입니다.
type LocalNet struct {
	Name      string `json:"name"`
	IP        string `json:"ip"`
	Broadcast string `json:"broadcast"`
	LinkLocal bool   `json:"link_local"` // 169.254.x.x: ENET 케이블을 PC에 바로 꽂으면 보통 이 주소가 잡힘
}

// ErrNoNetwork는 차량을 찾을 네트워크(IPv4 주소)가 하나도 없을 때 돌려줍니다.
var ErrNoNetwork = errors.New("IPv4 네트워크가 없습니다")

// localNets는 Discover가 쓰는 네트워크 목록 함수입니다(시험에서 목록 실패를 흉내 낼 때 바꿈).
var localNets = LocalNets

// LocalNets는 켜져 있는 IPv4 네트워크 목록을 돌려줍니다(루프백 제외).
func LocalNets() []LocalNet {
	var out []LocalNet
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	for _, ifc := range ifaces {
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := ifc.Addrs()
		if err != nil {
			continue
		}
		for _, a := range addrs {
			ipn, ok := a.(*net.IPNet)
			if !ok {
				continue
			}
			ip4 := ipn.IP.To4()
			if ip4 == nil {
				continue
			}
			mask := ipn.Mask
			if len(mask) == net.IPv6len {
				mask = mask[12:]
			}
			ln := LocalNet{Name: ifc.Name, IP: ip4.String(), LinkLocal: ip4[0] == 169 && ip4[1] == 254}
			if ones, bits := mask.Size(); bits == 32 && ones < 31 {
				b := make(net.IP, 4)
				for i := range b {
					b[i] = ip4[i] | ^mask[i]
				}
				ln.Broadcast = b.String()
			}
			out = append(out, ln)
		}
	}
	return out
}

// Probe는 차량 식별 요청을 어디로 어떻게 보낼지 정합니다.
type Probe struct {
	// Targets가 비어 있으면 이 PC의 모든 네트워크에 브로드캐스트하고,
	// 주소가 있으면 그 주소에만 보냅니다(직접 입력한 차량 주소).
	Targets  []string
	Timeout  time.Duration // 응답을 기다릴 시간(기본 1.5초)
	HSFZPort int           // 0이면 6811
	DoIPPort int           // 0이면 13400, 음수면 DoIP 요청을 보내지 않음
	First    bool          // 첫 응답을 받으면 바로 끝냄(차량 응답 확인용)
}

type udpSender struct {
	conn  *net.UDPConn
	local string
	dests []*net.UDPAddr
}

// Discover는 차량 식별 요청을 보내고 응답한 차량 목록을 돌려줍니다.
// 함께 돌려주는 LocalNet 목록은 화면에 '살펴본 네트워크'로 보여 주는 데 씁니다.
func Discover(ctx context.Context, p Probe) ([]Vehicle, []LocalNet, error) {
	if p.Timeout <= 0 {
		p.Timeout = 1500 * time.Millisecond
	}
	hsfzPort := p.HSFZPort
	if hsfzPort == 0 {
		hsfzPort = PortHSFZControl
	}
	doipPort := p.DoIPPort
	if doipPort == 0 {
		doipPort = PortDoIP
	}
	ports := []int{hsfzPort}
	if doipPort > 0 {
		ports = append(ports, doipPort)
	}

	nets := localNets()
	var senders []udpSender
	if len(p.Targets) > 0 {
		c, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4zero})
		if err != nil {
			return nil, nets, err
		}
		s := udpSender{conn: c}
		for _, t := range p.Targets {
			ip := net.ParseIP(t).To4()
			if ip == nil {
				continue
			}
			for _, port := range ports {
				s.dests = append(s.dests, &net.UDPAddr{IP: ip, Port: port})
			}
		}
		senders = append(senders, s)
	} else {
		for _, n := range nets {
			c, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.ParseIP(n.IP)})
			if err != nil {
				continue
			}
			s := udpSender{conn: c, local: n.Name}
			bcasts := []string{"255.255.255.255"}
			if n.Broadcast != "" {
				bcasts = append([]string{n.Broadcast}, bcasts...)
			}
			for _, b := range bcasts {
				for _, port := range ports {
					s.dests = append(s.dests, &net.UDPAddr{IP: net.ParseIP(b), Port: port})
				}
			}
			senders = append(senders, s)
		}
		if len(senders) == 0 {
			// 네트워크 목록을 얻지 못했을 때(드물게 Windows 네트워크 API가 실패): 모든 주소(0.0.0.0)에 묶은
			// 소켓 하나로 ENET 대역(169.254.0.0/16)과 전체 브로드캐스트를 보냅니다.
			if c, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4zero}); err == nil {
				s := udpSender{conn: c}
				for _, b := range []string{"169.254.255.255", "255.255.255.255"} {
					for _, port := range ports {
						s.dests = append(s.dests, &net.UDPAddr{IP: net.ParseIP(b), Port: port})
					}
				}
				senders = append(senders, s)
			}
		}
	}
	if len(senders) == 0 {
		return nil, nets, ErrNoNetwork
	}

	deadline := time.Now().Add(p.Timeout)
	found := make(chan Vehicle, 64)
	var wg sync.WaitGroup
	for _, s := range senders {
		_ = s.conn.SetDeadline(deadline)
		for _, d := range s.dests {
			req := HSFZIdentRequest
			if d.Port == doipPort {
				req = DoIPIdentRequest
			}
			// 보내기 실패(그 네트워크로는 브로드캐스트 불가 등)는 무시하고 나머지를 계속합니다.
			_, _ = s.conn.WriteToUDP(req, d)
		}
		wg.Add(1)
		go func(s udpSender) {
			defer wg.Done()
			buf := make([]byte, 1500)
			for {
				n, from, err := s.conn.ReadFromUDP(buf)
				if err != nil {
					// Windows는 닫힌 포트로 보낸 뒤 ICMP 응답 때문에 '연결 재설정' 오류를 한 번 돌려줍니다.
					// 시간이 남았으면 계속 받습니다.
					if errors.Is(err, os.ErrDeadlineExceeded) || errors.Is(err, net.ErrClosed) || time.Now().After(deadline) {
						return
					}
					continue
				}
				var id Ident
				var ok bool
				switch from.Port {
				case hsfzPort:
					id, ok = ParseHSFZIdent(buf[:n])
				case doipPort:
					id, ok = ParseDoIPIdent(buf[:n])
				}
				if !ok {
					continue
				}
				found <- Vehicle{IP: from.IP.String(), VIN: id.VIN, MAC: id.MAC, DiagAddr: id.DiagAddr, Protocol: id.Protocol, Local: s.local}
			}
		}(s)
	}
	stop := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			for _, s := range senders {
				_ = s.conn.SetDeadline(time.Now())
			}
		case <-stop:
		}
	}()
	go func() {
		wg.Wait()
		close(found)
	}()

	byIP := map[string]*Vehicle{}
	for v := range found {
		cur, ok := byIP[v.IP]
		if !ok {
			vv := v
			byIP[v.IP] = &vv
			if p.First {
				for _, s := range senders {
					_ = s.conn.SetDeadline(time.Now())
				}
			}
			continue
		}
		cur.merge(v)
	}
	close(stop)
	for _, s := range senders {
		_ = s.conn.Close()
	}
	out := make([]Vehicle, 0, len(byIP))
	for _, v := range byIP {
		out = append(out, *v)
	}
	sortVehicles(out)
	return out, nets, ctx.Err()
}

// sortVehicles는 ENET 직결(169.254.x.x)로 응답한 차량을 앞에 둡니다. 자동으로 고를 때 첫 차량을 쓰므로,
// 다른 네트워크(매장 공유기 등)에서 응답한 장치가 먼저 골라지지 않게 합니다.
func sortVehicles(out []Vehicle) {
	sort.Slice(out, func(i, j int) bool {
		li, lj := isLinkLocalIP(out[i].IP), isLinkLocalIP(out[j].IP)
		if li != lj {
			return li
		}
		return out[i].IP < out[j].IP
	})
}

func isLinkLocalIP(s string) bool {
	ip := net.ParseIP(s)
	return ip != nil && ip.IsLinkLocalUnicast()
}

// merge는 같은 차량이 HSFZ와 DoIP로 모두 응답했을 때 정보를 합칩니다(HSFZ 값을 우선).
func (v *Vehicle) merge(o Vehicle) {
	if v.Protocol != o.Protocol && v.Protocol != "HSFZ+DoIP" {
		v.Protocol = "HSFZ+DoIP"
	}
	if o.Protocol == "HSFZ" {
		if o.VIN != "" {
			v.VIN = o.VIN
		}
		if o.MAC != "" {
			v.MAC = o.MAC
		}
		if o.DiagAddr != "" {
			v.DiagAddr = o.DiagAddr
		}
	}
	if v.VIN == "" {
		v.VIN = o.VIN
	}
	if v.MAC == "" {
		v.MAC = o.MAC
	}
	if v.Local == "" {
		v.Local = o.Local
	}
}
