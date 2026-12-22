#!/usr/bin/env bash
# PC 두 대 모의 시험용 네트워크
#   car  ─(ENET 케이블)─ pcA ─(매장 와이파이)─ rtr(공유기·인터넷, 주소 변환·지연) ─ pcB(사무실 E-SYS PC)
#   car  169.254.77.1/16   pcA enet0 169.254.10.20/16 (ENET 직결 주소)
#   pcA wlan0 192.168.0.20/24 → rtr 192.168.0.1   rtr 203.0.113.1/24 ← pcB eth0 203.0.113.20/24
# 이 커널에는 netem(지연)이 없어, 공유기가 A→B(TCP 26801)를 지연 중계(delayrelay, 공유기 안)로 돌립니다.
# 손실은 iptables statistic(무작위 버림)으로 A↔공유기 구간에서 실제로 패킷을 버려 TCP 재전송이 일어나게 합니다.
# 사용: net.sh up | down | delay <한 방향 ms> [흔들림 ms] | loss <%> | cut | restore | enet down|up | show
set -u
source "$(dirname "$0")/lib.sh"; mkdir -p "$T"
cmd=${1:-show}
case "$cmd" in
up)
  for ns in car pcA rtr pcB; do ip netns add $ns; ip netns exec $ns ip link set lo up; done
  ip link add enet0 netns pcA type veth peer name zgw0 netns car
  ip -n pcA addr add 169.254.10.20/16 dev enet0; ip -n pcA link set enet0 up
  ip -n car addr add 169.254.77.1/16 dev zgw0; ip -n car link set zgw0 up
  ip link add wlan0 netns pcA type veth peer name lanA netns rtr
  ip -n pcA addr add 192.168.0.20/24 dev wlan0; ip -n pcA link set wlan0 up; ip -n pcA route add default via 192.168.0.1
  ip -n rtr addr add 192.168.0.1/24 dev lanA; ip -n rtr link set lanA up
  ip link add eth0 netns pcB type veth peer name wanB netns rtr
  ip -n pcB addr add 203.0.113.20/24 dev eth0; ip -n pcB link set eth0 up; ip -n pcB route add default via 203.0.113.1
  ip -n rtr addr add 203.0.113.1/24 dev wanB; ip -n rtr link set wanB up
  ip netns exec rtr sysctl -qw net.ipv4.ip_forward=1
  ip netns exec rtr iptables -t nat -A POSTROUTING -s 192.168.0.0/24 -o wanB -j MASQUERADE && echo "주소 변환(NAT) 켬"
  ip netns exec rtr iptables -t nat -A PREROUTING -i lanA -p tcp --dport 26801 -j REDIRECT --to-ports 36801
  ip netns exec rtr iptables -N ENRLOSS; ip netns exec rtr iptables -N ENRCUT
  ip netns exec rtr iptables -A INPUT -i lanA -j ENRCUT; ip netns exec rtr iptables -A OUTPUT -o lanA -j ENRCUT
  ip netns exec rtr iptables -A FORWARD -i lanA -j ENRCUT; ip netns exec rtr iptables -A FORWARD -o lanA -j ENRCUT
  ip netns exec rtr iptables -A INPUT -i lanA -j ENRLOSS; ip netns exec rtr iptables -A OUTPUT -o lanA -j ENRLOSS
  "$0" delay 25
  nohup ip netns exec rtr $T/bin/delayrelay -listen :36801 -upstream 203.0.113.20:26801 -ctl $T/delay.txt > $T/relay.log 2>&1 &
  echo $! > $T/relay.pid
  mkdir -p /run/enr
  for p in A B; do [ -e /run/enr/uts$p ] || { touch /run/enr/uts$p; unshare --uts=/run/enr/uts$p true; }; done
  nsenter --uts=/run/enr/utsA hostname SHOP-LAPTOP; nsenter --uts=/run/enr/utsB hostname OFFICE-ESYS
  ;;
down)
  [ -f $T/relay.pid ] && kill $(cat $T/relay.pid) 2>/dev/null
  for ns in car pcA rtr pcB; do ip netns del $ns 2>/dev/null; done
  for p in A B; do umount /run/enr/uts$p 2>/dev/null; rm -f /run/enr/uts$p; done
  ;;
delay)
  d=${2:-25}; j=${3:-0}
  echo "$d $j" > $T/delay.txt
  echo "인터넷 지연: 한 방향 ${d}ms(왕복 약 $((d*2))ms), 흔들림 0~${j}ms"
  ;;
loss)
  p=${2:-0}
  ip netns exec rtr iptables -F ENRLOSS
  [ "$p" != 0 ] && ip netns exec rtr iptables -A ENRLOSS -m statistic --mode random --probability $(python3 -c "print($p/100)") -j DROP
  echo "패킷 손실 ${p}% (A ↔ 공유기, 양방향)"
  ;;
cut)     ip netns exec rtr iptables -A ENRCUT -j DROP; echo "매장 인터넷 끊김(A ↔ 공유기 모든 패킷 버림)";;
restore) ip netns exec rtr iptables -F ENRCUT; echo "매장 인터넷 다시 됨";;
enet)    ip -n pcA link set enet0 ${2:-up}; echo "ENET 케이블 ${2:-up}";;
show)
  for ns in car pcA rtr pcB; do echo "== $ns"; ip -n $ns -br addr | grep -v '^lo'; done
  echo "지연(한 방향 ms, 흔들림): $(cat $T/delay.txt 2>/dev/null)"; ip netns exec rtr iptables -S ENRLOSS; ip netns exec rtr iptables -S ENRCUT
  ;;
esac
