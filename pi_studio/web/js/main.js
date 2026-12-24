// 서버 앱의 시작점. 데모는 demo/ 폴더에 따로 있는 시작점을 씁니다.
import { App } from './app.js';
import { serverHost } from './lib/net.js';

new App({ host: serverHost, root: document.getElementById('app') }).start();
