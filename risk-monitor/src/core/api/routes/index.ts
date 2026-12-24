// 경로 묶음을 앱에 붙인다. 각 파일의 경로는 여기 적은 앞부분 뒤에 이어진다.
import type { Hono } from 'hono';
import type { Env } from '../kit.ts';
import { alerts } from './alerts.ts';
import { dashboard } from './dashboard.ts';
import { indicators } from './indicators.ts';
import { detectors } from './detectors.ts';
import { cards } from './cards.ts';
import { docs } from './docs.ts';
import { ask } from './ask.ts';
import { agent } from './agent.ts';
import { boards } from './boards.ts';
import { library } from './library.ts';
import { pool } from './pool.ts';
import { entities } from './entities.ts';
import { connectors } from './connectors.ts';
import { admin } from './admin.ts';
import { demo } from './demo.ts';

export function mountRoutes(app: Hono<Env>): void {
  app.route('/api/alerts', alerts);
  app.route('/api/dashboard', dashboard);
  app.route('/api/indicators', indicators);
  // /api/detectors, /api/runs
  app.route('/api', detectors);
  app.route('/api/cards', cards);
  app.route('/api/docs', docs);
  // /api/ask, /api/sql, /api/catalog
  app.route('/api', ask);
  app.route('/api/agent', agent);
  app.route('/api/boards', boards);
  app.route('/api/library', library);
  app.route('/api/pool', pool);
  app.route('/api/entities', entities);
  app.route('/api/connectors', connectors);
  // /api/users, /api/audit, /api/settings, /api/notifications
  app.route('/api', admin);
  app.route('/api/demo', demo);
}
