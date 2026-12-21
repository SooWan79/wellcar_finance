package proto_test

import (
	"context"
	"encoding/hex"
	"os"
	"testing"
	"time"

	"enetremote/internal/fakecar"
	"enetremote/internal/proto"
)

// EdiabasLib가 읽는 위치(오프셋 6 DIAGADR10, 21 MAC, 39 VIN)와 같은 실제 형식의 응답입니다.
func TestParseHSFZIdent(t *testing.T) {
	raw := "000000320011" + hex.EncodeToString([]byte("DIAGADR10BMWMAC001A37123456BMWVINWBA3A5C50FF123456"))
	b, _ := hex.DecodeString(raw)
	if len(b) != 56 {
		t.Fatalf("시험 자료 길이 %d", len(b))
	}
	id, ok := proto.ParseHSFZIdent(b)
	if !ok {
		t.Fatal("해석 실패")
	}
	if id.VIN != "WBA3A5C50FF123456" || id.MAC != "001A37123456" || id.DiagAddr != "10" || id.Protocol != "HSFZ" {
		t.Fatalf("잘못 읽음: %+v", id)
	}
	// 만든 응답도 같은 형식이어야 함
	if got := proto.HSFZIdentResponse("WBA3A5C50FF123456", "001A37123456"); hex.EncodeToString(got) != raw {
		t.Fatalf("응답 생성이 다름: %x", got)
	}
	// 다른 제어어·짧은 자료는 거부
	if _, ok := proto.ParseHSFZIdent(proto.HSFZIdentRequest); ok {
		t.Fatal("요청을 응답으로 읽음")
	}
	bad := append([]byte{}, b...)
	bad[5] = 0x12
	if _, ok := proto.ParseHSFZIdent(bad); ok {
		t.Fatal("다른 제어어를 받아들임")
	}
}

func TestParseDoIPIdent(t *testing.T) {
	b := proto.DoIPIdentResponse("WBA11AA010CH00001", 0x0010, []byte{1, 2, 3, 4, 5, 6})
	id, ok := proto.ParseDoIPIdent(b)
	if !ok {
		t.Fatal("해석 실패")
	}
	if id.VIN != "WBA11AA010CH00001" || id.DiagAddr != "0010" || id.MAC != "010203040506" || id.Protocol != "DoIP" {
		t.Fatalf("잘못 읽음: %+v", id)
	}
	if _, ok := proto.ParseDoIPIdent(proto.DoIPIdentRequest); ok {
		t.Fatal("요청을 응답으로 읽음")
	}
	bad := append([]byte{}, b...)
	bad[1] = 0x00 // 버전 반전값이 틀림
	if _, ok := proto.ParseDoIPIdent(bad); ok {
		t.Fatal("틀린 머리말을 받아들임")
	}
}

func TestDiscoverUnicast(t *testing.T) {
	car, err := fakecar.Start("127.0.0.21", "WBAFAKE0000000021", true)
	if err != nil {
		t.Fatal(err)
	}
	defer car.Close()
	vs, _, err := proto.Discover(context.Background(), proto.Probe{Targets: []string{"127.0.0.21"}, Timeout: 500 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	if len(vs) != 1 {
		t.Fatalf("차량 수 %d: %+v", len(vs), vs)
	}
	v := vs[0]
	if v.IP != "127.0.0.21" || v.VIN != "WBAFAKE0000000021" || v.Protocol != "HSFZ+DoIP" || v.MAC != "001A37C0FFEE" {
		t.Fatalf("잘못 찾음: %+v", v)
	}
	// 응답 없는 주소는 빈 목록(포트가 닫혀 ICMP가 와도 오류 없이)
	vs, _, err = proto.Discover(context.Background(), proto.Probe{Targets: []string{"127.0.0.22"}, Timeout: 300 * time.Millisecond})
	if err != nil || len(vs) != 0 {
		t.Fatalf("없는 차량: %v %+v", err, vs)
	}
}

// 브로드캐스트 찾기는 0.0.0.0:6811을 써서 다른 시험과 부딪칠 수 있으므로 따로 켭니다.
// ENR_BROADCAST_TEST=1 go test ./internal/proto -run Broadcast
func TestDiscoverBroadcast(t *testing.T) {
	if os.Getenv("ENR_BROADCAST_TEST") == "" {
		t.Skip("ENR_BROADCAST_TEST=1 일 때만")
	}
	car, err := fakecar.Start("0.0.0.0", "WBAFAKEBROADCAST1", false)
	if err != nil {
		t.Fatal(err)
	}
	defer car.Close()
	vs, nets, err := proto.Discover(context.Background(), proto.Probe{Timeout: 800 * time.Millisecond})
	t.Logf("살펴본 네트워크: %+v", nets)
	if err != nil {
		t.Fatal(err)
	}
	if len(vs) == 0 {
		t.Fatal("브로드캐스트로 차량을 찾지 못함")
	}
	t.Logf("찾은 차량: %+v", vs)
}

// 네트워크 목록을 얻지 못해도(Windows API 실패 흉내) 0.0.0.0 소켓의 브로드캐스트로 찾는지 봅니다.
// ENR_BROADCAST_TEST=1 go test ./internal/proto -run Broadcast
func TestDiscoverBroadcastFallback(t *testing.T) {
	if os.Getenv("ENR_BROADCAST_TEST") == "" {
		t.Skip("ENR_BROADCAST_TEST=1 일 때만")
	}
	restore := proto.SetLocalNets(func() []proto.LocalNet { return nil })
	defer restore()
	car, err := fakecar.Start("0.0.0.0", "WBAFAKEFALLBACK01", false)
	if err != nil {
		t.Fatal(err)
	}
	defer car.Close()
	vs, _, err := proto.Discover(context.Background(), proto.Probe{Timeout: 800 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	if len(vs) == 0 {
		t.Fatal("목록 없이 보낸 브로드캐스트로 차량을 찾지 못함")
	}
	t.Logf("찾은 차량: %+v", vs)
}

// 자동 선택은 첫 차량이므로 ENET 직결(169.254) 차량이 다른 네트워크의 응답보다 앞이어야 합니다.
func TestSortVehiclesPrefersLinkLocal(t *testing.T) {
	v := []proto.Vehicle{{IP: "10.0.0.5"}, {IP: "192.168.0.9"}, {IP: "169.254.77.1"}, {IP: "127.0.0.2"}}
	proto.SortVehicles(v)
	if v[0].IP != "169.254.77.1" || v[1].IP != "10.0.0.5" {
		t.Fatalf("순서: %+v", v)
	}
}
