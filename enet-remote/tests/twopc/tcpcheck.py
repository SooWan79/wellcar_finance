# 한쪽에서 듣고 다른 쪽에서 접속해 왕복 시간을 잽니다(모의 네트워크 점검용).
import socket, sys, time
mode = sys.argv[1]
if mode == 'serve':
    s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(('0.0.0.0', int(sys.argv[2]))); s.listen(1)
    s.settimeout(15)
    c, a = s.accept(); print('접속 받음:', a[0], flush=True)
    while True:
        d = c.recv(64)
        if not d: break
        c.sendall(d)
else:
    host, port = sys.argv[2], int(sys.argv[3])
    t0 = time.time(); c = socket.create_connection((host, port), timeout=5); t1 = time.time()
    rtts = []
    for i in range(5):
        t = time.time(); c.sendall(b'ping'); c.recv(64); rtts.append((time.time() - t) * 1000)
    c.close()
    print('연결 %.0fms, 왕복 %s ms' % ((t1 - t0) * 1000, ' '.join('%.0f' % r for r in rtts)))
