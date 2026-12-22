// fakecar는 연습·시험용 가상 차량입니다. 묶음(zip)에는 practice\ENETRemote-PracticeCar.exe로 들어갑니다.
//
// 차 없이 A·B 연결을 미리 확인할 때 A PC에서 실행하고, A 화면의 '차량 주소 직접 입력'에 127.0.0.2를 넣습니다.
// VIN 읽기(22 F1 90)와 식별 요청에만 답하므로, E-SYS로 실제 코딩은 할 수 없습니다(연결 확인용).
//
//	go run ./cmd/fakecar -ip 127.0.0.2 -vin WBAPRACTICE000001
package main

import (
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"
	"time"

	"enetremote/internal/fakecar"
	"enetremote/internal/sys"
)

func main() {
	ip := flag.String("ip", "127.0.0.2", "가상 차량 주소(0.0.0.0이면 모든 주소에서 브로드캐스트 식별에도 답함)")
	vin := flag.String("vin", "WBAPRACTICE000001", "VIN(17자)")
	doip := flag.Bool("doip", false, "DoIP 식별(UDP 13400)에도 답함")
	flag.Parse()
	sys.SetConsoleTitle("ENET 원격 브리지 - 연습용 가상 차량")
	defer sys.DisableQuickEdit()() // 창을 눌러도 표시가 멈추지 않게

	car, err := fakecar.Start(*ip, *vin, *doip)
	if err != nil {
		fmt.Fprintln(os.Stderr, "오류: 가상 차량을 시작하지 못했습니다:", err)
		fmt.Fprintln(os.Stderr, "이미 실행 중이거나 다른 프로그램이 같은 포트(6801·6811)를 쓰고 있습니다.")
		fmt.Fprintln(os.Stderr, "이 창은 30초 뒤에 닫힙니다.")
		time.Sleep(30 * time.Second)
		os.Exit(1)
	}
	defer car.Close()

	fmt.Println("================================================================")
	fmt.Println(" ENET 원격 브리지 - 연습용 가상 차량 (실제 차량 아님)")
	fmt.Printf(" 주소 %s · VIN %s\n", *ip, *vin)
	fmt.Println("----------------------------------------------------------------")
	fmt.Printf(" 1. A 화면 '차량 주소 직접 입력'에 %s 를 넣고 저장하세요.\n", *ip)
	fmt.Println(" 2. B 화면의 '차량 응답 확인'을 누르면 위 VIN이 나와야 합니다.")
	fmt.Println(" 3. E-SYS로 연결하면 B·A 화면이 '통신 중'이 됩니다.")
	fmt.Println("    (가상 차량은 VIN 읽기에만 답하므로 E-SYS에는 오류가 나는 것이 정상입니다)")
	fmt.Println(" 연습이 끝나면 먼저 이 창을 닫은 뒤, A 화면의 '차량 주소 직접 입력'을 비우고 저장하세요.")
	fmt.Println("================================================================")

	go func() {
		var idents, conns, active int64 = -1, -1, -1
		for range time.Tick(time.Second) {
			i, c, a := car.Idents.Load(), car.Conns.Load(), car.Active.Load()
			if i != idents || c != conns || a != active {
				idents, conns, active = i, c, a
				fmt.Printf("[%s] 식별 요청 %d회 · 진단 연결 %d회 (지금 열린 연결 %d개)\n", time.Now().Format("15:04:05"), i, c, a)
			}
		}
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	<-sig
}
