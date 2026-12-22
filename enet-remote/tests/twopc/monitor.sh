#!/usr/bin/env bash
# A·B 연결 상태가 바뀔 때마다 시각과 함께 기록: monitor.sh <초>  (끊김·복구 시각 재기)
source "$(dirname "$0")/lib.sh"
TA=$(ptok A); TB=$(ptok B); last=""; t0=$(date +%s.%N)
end=$(( $(date +%s) + ${1:-60} ))
while [ $(date +%s) -lt $end ]; do
  a=$(ip netns exec pcA curl -s --max-time 2 -H "X-ENR-Token: $TA" http://127.0.0.1:18601/api/status | python3 -c 'import json,sys
try:
  d=json.load(sys.stdin); l=d["link"]; print(l["state"]+("("+l["error"][:60]+")" if l.get("error") else ""))
except Exception: print("?")')
  b=$(ip netns exec pcB curl -s --max-time 2 -H "X-ENR-Token: $TB" http://127.0.0.1:18602/api/status | python3 -c 'import json,sys
try:
  d=json.load(sys.stdin); print(d["link"]["state"]+"/E-SYS 연결 "+str(d["traffic"]["active"]))
except Exception: print("?")')
  cur="A=$a | B=$b"
  if [ "$cur" != "$last" ]; then printf '%6.1fs %s\n' "$(echo "$(date +%s.%N) - $t0" | bc)" "$cur"; last=$cur; fi
  sleep 0.5
done
