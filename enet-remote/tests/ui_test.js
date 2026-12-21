// 화면 시험: A·B 프로그램과 가상 차량을 먼저 띄운 뒤 실행합니다.
//   NODE_PATH=$(npm root -g) node tests/ui_test.js
// 환경 변수: A_URL(기본 http://127.0.0.1:18601/), B_URL(기본 http://127.0.0.1:18602/),
//           ESYS_PORT(기본 6801), SHOT_DIR(캡처를 남길 폴더, 선택), EXPECT_VIN(선택)
// 순서: B에서 연결 키 복사 → A에 붙여 넣고 연결 → 양쪽 초록 → 가상 E-SYS가 B의 6801로 VIN 읽기
//      → 통신 중 표시 → B의 '차량 응답 확인' → A 끊기·다시 연결 → 잘못된 키 안내 → 좁은 화면 넘침 없음
const { chromium } = require('playwright');
const net = require('net');
const fs = require('fs');
const path = require('path');

const A_URL = process.env.A_URL || 'http://127.0.0.1:18601/';
const B_URL = process.env.B_URL || 'http://127.0.0.1:18602/';
const ESYS_PORT = +(process.env.ESYS_PORT || 6801);
const SHOT_DIR = process.env.SHOT_DIR || '';
const EXPECT_VIN = process.env.EXPECT_VIN || '';

let step = 0;
function ok(msg) { step++; console.log(`  [${step}] ${msg}`); }
function fail(msg) { console.error('실패: ' + msg); process.exit(1); }

async function shot(page, name) {
  if (!SHOT_DIR) return;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, name + '.png'), fullPage: true });
}

async function waitText(page, sel, re, ms = 15000) {
  try {
    await page.waitForFunction(([s, src]) => {
      const e = document.querySelector(s);
      return e && new RegExp(src).test(e.textContent);
    }, [sel, re.source], { timeout: ms });
  } catch (e) {
    const t = await page.$eval(sel, (e) => e.textContent).catch(() => '(없음)');
    fail(`${sel} 가 /${re.source}/ 가 되지 않음 (지금: ${t})`);
  }
}

// HSFZ 진단 요청(F4 → 10, 22 F1 90 = VIN 읽기)을 보내고 응답 틀을 받습니다. 연결은 열어 둔 채 돌려줍니다.
function esysReadVin() {
  return new Promise((resolve, reject) => {
    const sock = net.connect(ESYS_PORT, '127.0.0.1');
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => { sock.destroy(); reject(new Error('응답 없음')); }, 10000);
    sock.on('connect', () => {
      const body = Buffer.from([0xF4, 0x10, 0x22, 0xF1, 0x90]);
      const hdr = Buffer.alloc(6);
      hdr.writeUInt32BE(body.length, 0);
      hdr.writeUInt16BE(0x0001, 4);
      sock.write(Buffer.concat([hdr, body]));
    });
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 6) {
        const n = buf.readUInt32BE(0);
        if (buf.length < 6 + n) break;
        const ctl = buf.readUInt16BE(4);
        const body = buf.subarray(6, 6 + n);
        buf = buf.subarray(6 + n);
        if (ctl === 0x0001) {
          clearTimeout(timer);
          resolve({ sock, uds: body.subarray(2) });
          return;
        }
      }
    });
    sock.on('error', (e) => { clearTimeout(timer); reject(e); });
  });
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: SHOT_DIR ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write'] });
  const errors = [];
  const watch = (p, who) => {
    p.on('console', (m) => { if (m.type() === 'error') errors.push(`${who}: ${m.text()}`); });
    p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  };
  const pb = await ctx.newPage(); watch(pb, 'B');
  const pa = await ctx.newPage(); watch(pa, 'A');

  console.log('화면 시험 시작');
  await pb.goto(B_URL);
  await waitText(pb, '#keyText', /^ENR1-/);
  await waitText(pb, '#esysUrl', /tcp:\/\/127\.0\.0\.1:\d+/);
  const key = (await pb.textContent('#keyText')).trim();
  ok('B 화면: 연결 키와 E-SYS 주소 표시');

  // 복사 버튼 → 클립보드
  await pb.click('#btnCopyKey');
  const clip = await pb.evaluate(() => navigator.clipboard.readText());
  if (clip !== key) fail('연결 키 복사 결과가 다름');
  await waitText(pb, '#toast', /복사했습니다/);
  ok('B: 연결 키 복사 버튼');

  await pa.goto(A_URL);
  await waitText(pa, '#stCar', /찾음|직접 입력/);
  ok('A 화면: 차량 상태 표시 (' + (await pa.textContent('#stCarSub')) + ')');
  if (EXPECT_VIN) await waitText(pa, '#carList', new RegExp(EXPECT_VIN));

  // 잘못된 키는 안내만 하고 저장하지 않음
  await pa.fill('#keyInput', 'ENR1-AAAAA-BBBBB');
  await pa.click('#btnSaveKey');
  await waitText(pa, '#toast', /빠졌거나 바뀌었습니다|형식이 아닙니다/);
  ok('A: 잘못된 연결 키 안내');

  await pa.fill('#keyInput', key);
  await pa.click('#btnConnect');
  await waitText(pa, '#stLink', /연결됨/);
  await waitText(pb, '#stLink', /연결됨/);
  await waitText(pb, '#stCar', /찾음|직접 입력/);
  ok('A→B 연결: 양쪽 "연결됨", B에 차량 정보 전달');
  if ((await pa.inputValue('#keyInput')) !== '') fail('저장 뒤 입력칸이 비지 않음');
  await waitText(pa, '#keySaved', /저장된 키: ENR1-/);
  await waitText(pa, '#stEsys', /준비됨/);
  await waitText(pb, '#stEsys', /준비됨/);
  ok('양쪽 3단계 "준비됨"');
  await waitText(pa, '#tfRtt', /\d+ms/);
  ok('왕복 지연 표시: ' + (await pa.textContent('#tfRtt')));

  // 가상 E-SYS: B의 6801로 VIN 읽기
  const { sock, uds } = await esysReadVin();
  if (uds[0] !== 0x62 || uds[1] !== 0xF1 || uds[2] !== 0x90) fail('VIN 응답 형식: ' + uds.toString('hex'));
  const vin = uds.subarray(3).toString('ascii');
  if (EXPECT_VIN && vin !== EXPECT_VIN) fail('VIN 다름: ' + vin);
  ok('E-SYS 흉내: tcp://127.0.0.1:' + ESYS_PORT + ' 로 VIN 읽기 → ' + vin);
  await waitText(pa, '#stEsys', /통신 중/);
  await waitText(pb, '#stEsys', /통신 중/);
  await waitText(pb, '#tfActive', /^1$/);
  await waitText(pb, '#logList', /E-SYS 통신 시작/);
  ok('통신 중 표시와 기록');
  await pb.bringToFront();
  await shot(pb, 'b_busy');
  await pa.bringToFront();
  await shot(pa, 'a_busy');
  sock.end();
  await waitText(pa, '#logList', /E-SYS 통신 끝/);
  await waitText(pb, '#stEsys', /준비됨/);
  ok('E-SYS 연결을 닫으면 통신 끝 기록');

  // B: 차량 응답 확인
  await pb.click('#btnCheckCar');
  await waitText(pb, '#checkResult', /차량 응답 확인/);
  ok('B: 차량 응답 확인 → ' + (await pb.textContent('#checkResult')));

  // A: 끊기 → B는 기다림 → 다시 연결
  await pa.click('#btnDisconnect');
  await waitText(pa, '#stLink', /끊김/);
  await waitText(pb, '#stLink', /기다리는 중/);
  ok('A 끊기 → B "기다리는 중"');
  await pa.click('#btnConnect');
  await waitText(pa, '#stLink', /연결됨/);
  await waitText(pb, '#stLink', /연결됨/);
  ok('A 다시 연결');

  // 좁은 창(휴대폰·작은 노트북)에서 가로 넘침 없음
  for (const p of [pa, pb]) {
    await p.setViewportSize({ width: 420, height: 900 });
    await p.waitForTimeout(300);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (over > 1) fail('좁은 화면에서 가로로 ' + over + 'px 넘침');
    await p.setViewportSize({ width: 1280, height: 900 });
  }
  ok('좁은 화면 가로 넘침 없음');

  // 사용 안내 열림
  const g = await ctx.newPage(); watch(g, '안내');
  await g.goto(A_URL + 'guide');
  await waitText(g, 'h1', /ENET 원격 브리지/);
  ok('사용 안내 열림');
  await g.close();

  // 보안: 토큰 없는 API 호출·다른 Host 머리글은 거절(브라우저 밖에서 확인)
  const code = (url, host) => new Promise((res) => {
    const u = new URL(url);
    const req = require('http').get({ host: u.hostname, port: u.port, path: u.pathname, headers: host ? { Host: host } : {} }, (r) => { r.resume(); res(r.statusCode); });
    req.on('error', () => res(0));
  });
  if ((await code(A_URL + 'api/status')) !== 403) fail('토큰 없이 상태 조회가 됨');
  if ((await code(B_URL, 'evil.example.com')) !== 403) fail('다른 Host 머리글을 받아들임');
  if ((await code(B_URL + 'api/hello')) !== 200) fail('hello 응답 없음');
  ok('토큰 없는 API·다른 Host 거절(403)');

  await pa.bringToFront();
  await pa.waitForTimeout(1200);
  await shot(pa, 'a_ready');
  await pb.bringToFront();
  await shot(pb, 'b_ready');

  if (errors.length) fail('JS 오류:\n' + errors.join('\n'));
  ok('JS 콘솔 오류 0건');
  await browser.close();
  console.log(`화면 시험 통과 (${step}단계)`);
})().catch((e) => fail(e.stack || String(e)));
