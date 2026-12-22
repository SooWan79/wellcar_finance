// ENET 원격 브리지 화면: 1초마다 상태를 받아 그리고, 버튼은 /api/do로 기능을 부릅니다.
// 차량·상대 PC에서 온 값은 모두 textContent로 넣습니다(HTML로 해석하지 않음).
(() => {
  'use strict';
  const token = document.querySelector('meta[name="enr-token"]').content;
  const role = document.querySelector('meta[name="enr-role"]').content;
  const $ = (id) => document.getElementById(id);
  let first = true;
  let lastLogSeq = -1;
  let fails = 0;
  let last = null;

  async function api(path, body) {
    const opt = { headers: { 'X-ENR-Token': token }, cache: 'no-store' };
    if (body !== undefined) {
      opt.method = 'POST';
      opt.headers['Content-Type'] = 'application/json';
      opt.body = JSON.stringify(body);
    }
    const r = await fetch(path, opt);
    return r.json();
  }

  async function act(action, args, okMsg) {
    try {
      const r = await api('/api/do', { action, args: args || {} });
      if (r.ok) toast(okMsg || r.msg || '완료');
      else toast(r.error || '실패했습니다', true);
      refreshSoon();
      return r.ok;
    } catch (e) {
      toast('프로그램에 연결할 수 없습니다', true);
      return false;
    }
  }

  let toastTimer = 0;
  function toast(msg, isErr) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast' + (isErr ? ' err' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, isErr ? 6000 : 3000);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      ta.remove();
      return ok;
    }
  }

  function setStep(id, cls, state, sub) {
    const el = $(id);
    el.className = 'step' + (cls ? ' ' + cls : '');
    el.querySelector('.step-state').textContent = state;
    el.querySelector('.step-sub').textContent = sub || '';
  }

  function fmtBytes(n) {
    if (n < 1024) return n + 'B';
    if (n < 1048576) return (n / 1024).toFixed(1) + 'KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + 'MB';
    return (n / 1073741824).toFixed(2) + 'GB';
  }

  function rttText(ms) {
    if (!ms) return '';
    return '왕복 지연 ' + ms + 'ms' + (ms > 300 ? ' (느림)' : '');
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // ---- 공통 ----
  function renderCommon(s) {
    $('pcName').textContent = s.name || '';
    $('updated').textContent = s.updated ? '(' + s.updated + ' 기준)' : '';
    const tf = s.traffic || {};
    $('tfActive').textContent = tf.active || 0;
    $('tfUp').textContent = fmtBytes(tf.to_car || 0);
    $('tfDown').textContent = fmtBytes(tf.from_car || 0);
    const rtt = s.link && s.link.state === 'connected' ? s.link.rtt_ms : 0;
    const r = $('tfRtt');
    r.textContent = rtt ? rtt + 'ms' : '—';
    r.style.color = rtt > 300 ? 'var(--warn)' : '';

    // 기록(새것이 위)
    const logs = s.logs || [];
    const top = logs.length ? logs[logs.length - 1].seq : 0;
    if (top !== lastLogSeq) {
      lastLogSeq = top;
      const ul = $('logList');
      ul.textContent = '';
      for (let i = logs.length - 1; i >= 0; i--) {
        const ln = logs[i];
        const li = el('li');
        li.appendChild(el('span', 't', ln.t));
        li.appendChild(el('span', ln.lvl, ln.msg));
        ul.appendChild(li);
      }
    }

    // 이 PC 설정
    const pc = s.pc || {};
    const showAuto = role === 'B' && pc.autostart_supported;
    $('autoRow').hidden = !showAuto;
    if (showAuto) $('autoChk').checked = !!pc.autostart;
    $('fwRow').hidden = !pc.firewall_supported;
    $('pcNone').hidden = showAuto || pc.firewall_supported || pc.icon_supported;
    if (pc.firewall_supported) {
      const chip = $('fwState');
      const map = { ok: ['허용됨', 'ok'], missing: ['규칙 없음', 'warn'], checking: ['확인 중', ''], unknown: ['확인 불가', ''] };
      const m = map[pc.firewall] || ['확인 불가', ''];
      chip.textContent = m[0];
      chip.className = 'chip' + (m[1] ? ' ' + m[1] : '');
      $('btnFw').hidden = pc.firewall === 'ok';
      $('fwHint').textContent = pc.firewall === 'ok'
        ? '설치 프로그램이나 이 버튼으로 추가한 허용 규칙이 있습니다.'
        : (role === 'B'
          ? 'A PC의 연결을 받으려면 Windows 방화벽 허용이 필요합니다. 버튼을 누르고 관리자 확인 창에서 "예"를 누르세요.'
          : '차량 찾기 응답이 막히지 않도록 허용 규칙을 추가하세요(설치 프로그램으로 설치했다면 이미 있습니다).');
    }
    $('iconRow').hidden = !pc.icon_supported;
    if (pc.icon_supported) {
      const chip = $('iconState');
      const map = { ok: ['있음', 'ok'], missing: ['없음', 'warn'], temp: ['만들 수 없음', 'warn'] };
      const m = map[pc.icon] || ['확인 불가', ''];
      chip.textContent = m[0];
      chip.className = 'chip' + (m[1] ? ' ' + m[1] : '');
      $('btnIcon').hidden = pc.icon !== 'missing';
      $('iconHint').textContent = pc.icon === 'ok'
        ? '바탕 화면에 "' + pc.icon_name + '" 아이콘이 있습니다. 다음부터 이 아이콘을 두 번 눌러 실행하세요.'
        : (pc.icon === 'temp'
          ? '압축 파일(zip)을 풀지 않고 그 안에서 바로 실행 중입니다. 압축을 "모두 풀기"로 푼 뒤 그 폴더의 프로그램을 실행하면 아이콘이 생깁니다.'
          : '바탕 화면에 실행 아이콘이 없습니다. 버튼을 누르면 지금 실행 중인 프로그램 파일을 여는 아이콘을 만듭니다.');
    }
  }

  // ---- A: 차량측 ----
  function renderA(s) {
    const car = s.car || {};
    const link = s.link || {};
    const sel = car.selected || {};
    switch (car.state) {
      case 'found':
        setStep('stepCar', 'ok', '찾음', (sel.vin || 'VIN 없음') + ' · ' + sel.ip + (sel.local ? ' (' + sel.local + ')' : ''));
        break;
      case 'lost':
        setStep('stepCar', 'warn', '응답 없음', '마지막 주소 ' + (car.target || '') + ' · ENET 케이블·시동(점화) 확인');
        break;
      case 'manual':
        setStep('stepCar', 'warn', '직접 입력한 주소', car.target + ' (식별 응답 없음, 그래도 이 주소로 연결)');
        break;
      default:
        setStep('stepCar', 'busy', '찾는 중', car.has_link_local
          ? 'ENET 네트워크는 잡힘 · 시동(점화)을 켜 두세요'
          : 'ENET 주소(169.254.x.x)를 기다리는 중 · 케이블 연결 후 1분쯤 걸림');
    }

    if (link.state === 'connected') {
      setStep('stepLink', 'ok', '연결됨', (link.peer || 'B PC') + ' · ' + link.addr + (link.rtt_ms ? ' · ' + rttText(link.rtt_ms) : ''));
    } else if (link.state === 'connecting') {
      setStep('stepLink', 'busy warn', '연결 중', (link.key_addrs || []).join(', '));
    } else if (link.state === 'retry') {
      setStep('stepLink', 'busy warn', '다시 연결 중', link.error);
    } else if (!link.key_set) {
      setStep('stepLink', '', '연결 키 필요', 'B 화면의 연결 키를 붙여 넣으세요');
    } else if (link.error) {
      setStep('stepLink', 'err', '연결 안 됨', link.error);
    } else {
      setStep('stepLink', '', '끊김', '연결 버튼을 누르세요');
    }

    const tf = s.traffic || {};
    if (tf.active > 0) {
      setStep('stepEsys', 'ok busy', '통신 중', '연결 ' + tf.active + '개 · ' + tf.since + '부터');
    } else if (link.state === 'connected' && (car.state === 'found' || car.state === 'manual')) {
      setStep('stepEsys', '', '준비됨', 'B PC의 E-SYS에서 연결하세요');
    } else {
      setStep('stepEsys', '', '대기', '1·2단계가 초록색이 되면 E-SYS에서 연결');
    }

    $('keySaved').textContent = link.key_set
      ? '저장된 키: ' + link.key_masked + ' → B 주소 ' + (link.key_addrs || []).join(', ') + ' · 포트 ' + link.key_port
      : (link.key_error ? '저장된 키를 읽지 못했습니다: ' + link.key_error : '아직 저장된 키가 없습니다.');
    updateConnectButtons(link);
    if (first) {
      $('overrideInput').value = link.override || '';
      $('carIpInput').value = car.manual_ip || '';
      if (car.manual_ip) $('manualBox').open = true;
    }

    // 차량 목록
    const list = $('carList');
    const cars = car.list || [];
    const key = JSON.stringify([cars, car.target, car.state]);
    if (list.dataset.key !== key) {
      list.dataset.key = key;
      list.textContent = '';
      if (!cars.length) {
        list.appendChild(el('div', 'empty', car.state === 'manual'
          ? '직접 입력한 주소 ' + car.target + '로 연결합니다.'
          : (car.state === 'lost' ? '차량이 응답하지 않습니다.' : '아직 응답한 차량이 없습니다.')));
      }
      for (const v of cars) {
        const lab = el('label', 'car' + (v.ip === car.target ? ' sel' : ''));
        const rb = el('input');
        rb.type = 'radio';
        rb.name = 'car';
        rb.checked = v.ip === car.target;
        rb.disabled = !!car.manual_ip;
        rb.addEventListener('change', () => act('select_car', { ip: v.ip }));
        lab.appendChild(rb);
        const box = el('div');
        box.appendChild(el('div', 'vin', v.vin || 'VIN 없음'));
        box.appendChild(el('div', 'meta', v.ip + ' · ' + (v.local || (car.manual_ip ? '직접 입력' : '전체 브로드캐스트')) + ' · ' + v.protocol + (v.mac ? ' · MAC ' + v.mac : '')));
        lab.appendChild(box);
        list.appendChild(lab);
      }
    }
    $('carHint').textContent = car.last_seen ? '마지막 응답 ' + car.last_seen : '';

    const nets = $('netList');
    const nkey = JSON.stringify(car.nets || []);
    if (nets.dataset.key !== nkey) {
      nets.dataset.key = nkey;
      nets.textContent = '';
      const ns = car.nets || [];
      if (!ns.length) nets.appendChild(el('li', '', '켜진 네트워크가 없습니다'));
      for (const n of ns) {
        nets.appendChild(el('li', n.link_local ? 'll' : '', n.name + ': ' + n.ip + (n.link_local ? ' (ENET 직결 주소)' : '')));
      }
    }
  }

  // 붙여 넣기만 해도 '연결'을 누를 수 있게(누르면 키를 저장한 뒤 연결)
  function updateConnectButtons(link) {
    const typed = $('keyInput').value.trim() !== '';
    const busy = link.want && link.state !== 'off';
    $('btnConnect').disabled = busy ? !typed : !(link.key_set || typed);
    $('btnSaveKey').disabled = !typed;
    $('btnDisconnect').disabled = !link.want;
  }

  // ---- B: E-SYS측 ----
  function renderB(s) {
    const link = s.link || {};
    const car = s.car || {};
    if (link.state === 'connected') {
      setStep('stepLink', 'ok', '연결됨', (link.peer || 'A PC') + ' · ' + link.addr + (link.rtt_ms ? ' · ' + rttText(link.rtt_ms) : ''));
    } else if (link.state === 'error') {
      setStep('stepLink', 'err', '연결을 받을 수 없음', link.listen_error);
    } else {
      setStep('stepLink', 'busy', '기다리는 중', '포트 ' + link.listen_port + '에서 A PC의 연결을 기다립니다');
    }

    if (link.state !== 'connected' || !s.car_known) {
      setStep('stepCar', '', '—', 'A PC가 연결되면 표시됩니다');
    } else if (car.state === 'found') {
      setStep('stepCar', 'ok', '찾음', (car.vin || 'VIN 없음') + ' · ' + car.ip + (car.net ? ' (A의 ' + car.net + ')' : ''));
    } else if (car.state === 'lost') {
      setStep('stepCar', 'warn', '응답 없음', 'A 쪽 ENET 케이블·시동(점화) 확인');
    } else if (car.state === 'manual') {
      setStep('stepCar', 'warn', '직접 입력한 주소', car.ip);
    } else {
      setStep('stepCar', 'busy', 'A가 찾는 중', 'A 쪽 ENET 케이블·시동(점화) 확인');
    }

    const es = s.esys || {};
    const tf = s.traffic || {};
    if (tf.active > 0) {
      setStep('stepEsys', 'ok busy', '통신 중', '연결 ' + tf.active + '개 · ' + tf.since + '부터');
    } else if (!es.url) {
      setStep('stepEsys', 'err', 'E-SYS 포트를 열지 못함', '아래 포트 목록과 기록을 보세요');
    } else if (link.state === 'connected' && s.car_known && (car.state === 'found' || car.state === 'manual')) {
      setStep('stepEsys', '', '준비됨', 'E-SYS에서 ' + es.url + ' 접속');
    } else {
      setStep('stepEsys', '', '대기', 'E-SYS 주소: ' + es.url);
    }

    $('esysUrl').textContent = es.url || '(열지 못함)';
    const pl = $('portList');
    const pkey = JSON.stringify(es.ports || []);
    if (pl.dataset.key !== pkey) {
      pl.dataset.key = pkey;
      pl.textContent = '';
      for (const p of es.ports || []) {
        const li = el('li', p.ok ? '' : 'bad', (p.proto === 'udp' ? 'UDP ' : 'TCP ') + (p.local || p.car) + (p.ok ? ' 열림' : ' 실패'));
        if (!p.ok) li.title = p.err;
        pl.appendChild(li);
      }
    }
    const ck = s.check || {};
    const cr = $('checkResult');
    cr.textContent = ck.time ? ck.time + ' ' + ck.msg : '';
    cr.className = 'check' + (ck.pending ? '' : (ck.ok ? ' ok' : (ck.time ? ' bad' : '')));
    $('btnCheckCar').disabled = link.state !== 'connected';

    const key = s.key || {};
    $('keyText').textContent = key.text || '—';
    $('keyAddrs').textContent = (key.addrs || []).join(', ') || '없음 — 외부 주소를 적거나 VPN을 켜세요';
    $('keyPort').textContent = key.port || '—';
    if (first) {
      $('extraInput').value = (key.extra || []).join(', ');
      $('portInput').value = key.port || '';
      const p = (es.url || '').split(':').pop();
      $('esysPortInput').value = p || 6801;
    }
  }

  function render(s) {
    last = s;
    renderCommon(s);
    if (role === 'A') renderA(s); else renderB(s);
    first = false;
  }

  let pollTimer = 0;
  async function poll() {
    clearTimeout(pollTimer);
    try {
      const s = await api('/api/status');
      fails = 0;
      $('offline').hidden = true;
      render(s);
    } catch (e) {
      fails++;
      if (fails >= 2) $('offline').hidden = false;
    }
    pollTimer = setTimeout(poll, 1000);
  }
  function refreshSoon() { clearTimeout(pollTimer); pollTimer = setTimeout(poll, 150); }

  // ---- 버튼 ----
  function on(id, fn) { const e = $(id); if (e) e.addEventListener('click', fn); }

  if (role === 'A') {
    on('btnSaveKey', async () => {
      const v = $('keyInput').value.trim();
      if (!v) { toast('B 화면의 연결 키를 붙여 넣으세요', true); return; }
      if (await act('set_key', { key: v })) $('keyInput').value = '';
    });
    on('btnConnect', async () => {
      const v = $('keyInput').value.trim();
      if (v) {
        if (!(await act('set_key', { key: v }))) return;
        $('keyInput').value = '';
      }
      act('connect');
    });
    on('btnDisconnect', () => act('disconnect'));
    $('keyInput').addEventListener('input', () => { if (last) updateConnectButtons(last.link || {}); });
    on('btnOverride', () => act('set_override', { addrs: $('overrideInput').value }));
    on('btnRescan', () => act('rescan'));
    on('btnCarIp', () => act('set_car_ip', { ip: $('carIpInput').value }));
  } else {
    on('btnCopyKey', async () => {
      const t = last && last.key ? last.key.text : '';
      toast(t && (await copyText(t)) ? '연결 키를 복사했습니다. A PC 화면에 붙여 넣으세요' : '복사하지 못했습니다. 키를 직접 선택해 복사하세요', !t);
    });
    on('btnCopyUrl', async () => {
      const t = $('esysUrl').textContent;
      toast((await copyText(t)) ? 'E-SYS 주소를 복사했습니다' : '복사하지 못했습니다', false);
    });
    on('btnRegen', async () => {
      const b = $('btnRegen');
      if (b.dataset.armed !== '1') {
        b.dataset.armed = '1';
        b.textContent = '한 번 더 누르면 새 키';
        setTimeout(() => { b.dataset.armed = ''; b.textContent = '새 키 만들기'; }, 4000);
        toast('새 키를 만들면 지금 키를 가진 A는 연결할 수 없습니다. 한 번 더 누르면 만듭니다');
        return;
      }
      b.dataset.armed = '';
      b.textContent = '새 키 만들기';
      act('regen_key');
    });
    on('btnExtra', () => act('set_extra', { addrs: $('extraInput').value }));
    on('btnPort', () => act('set_port', { port: $('portInput').value }));
    on('btnEsysPort', () => act('set_esys_port', { port: $('esysPortInput').value }));
    on('btnCheckCar', () => act('check_car'));
    const chk = $('autoChk');
    if (chk) chk.addEventListener('change', () => act('autostart', { on: chk.checked ? '1' : '0' }));
  }
  on('btnFw', () => act('firewall'));
  on('btnIcon', () => act('desktop_icon'));

  poll();
})();
