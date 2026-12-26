// 기준을 저장하기 전에 결과가 어떻게 달라지는지 세어 본다. 서버에서는 다른 프로세스가 맡는다.
import type { AppContext } from '../context.ts';
import { notFound } from '../context.ts';
import type { EntityNode, IndicatorPreview } from '../api/contract.ts';
import type { User } from '../types.ts';
import { DetectConfig } from '../detect/config.ts';
import { learnedScore } from '../detect/engine.ts';
import { sourcesIn, without } from '../detect/ready.ts';
import { DETECTOR_IMPLS } from '../detect/ai/index.ts';
import type { AiFinding } from '../detect/ai/types.ts';
import { sameRef } from '../dict/voucher.ts';
import { descendants } from '../scope.ts';
import { getSetting } from '../sys/schema.ts';
import { addDays } from '../time.ts';
import { findDetector, targetOf } from './detectors.ts';
import { operating, previewIndicator, saveSetting, trial } from './indicators.ts';
import type { SettingPatch } from './indicators.ts';

export interface PreviewJob { kind: 'indicator' | 'detector'; tree: EntityNode[]; user: User; id: string; entity: string; patch: SettingPatch }

export const preview = (ctx: AppContext, job: PreviewJob): Promise<IndicatorPreview> => (ctx.preview ? ctx.preview(job) : runPreview(ctx, job));

export async function runPreview(ctx: AppContext, { kind, tree, user, id, entity, patch }: PreviewJob): Promise<IndicatorPreview> {
  return kind === 'indicator' ? previewIndicator(ctx, tree, user, id, entity, patch) : previewDetector(ctx, tree, user, id, entity, patch);
}

/** 새 민감도로 다시 찾아본다. 거르는 순서와 기간은 엔진과 같다 */
function previewDetector(ctx: AppContext, tree: EntityNode[], user: User, id: string, entity: string, patch: SettingPatch): IndicatorPreview {
  const meta = findDetector(id);
  const target = targetOf(meta);
  const impl = DETECTOR_IMPLS.find((d) => d.id === id);
  if (!impl) throw notFound('찾는 탐지기가 없습니다.');
  const codes = operating(tree, entity === '*' ? tree.map((e) => e.entity_code) : descendants(tree, entity));
  const now = new DetectConfig(ctx.sys, tree);
  const next = trial(ctx.sys, () => { saveSetting(ctx, tree, target, entity, patch, user.id); return new DetectConfig(ctx.sys, tree); });
  const today = ctx.today();
  const from = addDays(today, -getSetting(ctx.sys, 'alertWindowDays', 90));
  const scoreOf = learnedScore(ctx.sys);
  const { fit } = sourcesIn(ctx);

  const find = (cfg: DetectConfig): Map<string, AiFinding> => {
    const on = tree.filter((e) => codes.includes(e.entity_code) && cfg.active(id, e.entity_code) && fit(meta, e.entity_code).runs);
    const out = new Map<string, AiFinding>();
    if (!on.length) return out;
    const gaps = on.flatMap((e) => fit(meta, e.entity_code).gaps);
    for (const f of without(ctx.mart, gaps, () => impl.run({ db: ctx.mart, today, entities: on, params: (c) => cfg.get(id, c).params, alertFrom: from })).findings) {
      const key = `${f.entity_code}|${f.ref_type}|${sameRef(f.ref_type, String(f.ref_id))}`;
      if (f.event_date.slice(0, 10) < from || f.event_date.slice(0, 10) > today || scoreOf(id, f) < Number(cfg.get(id, f.entity_code).params.cut ?? 80)) continue;
      const old = out.get(key);
      if (!old || old.score < f.score) out.set(key, f);
    }
    return out;
  };
  const [before, after] = [find(now), find(next)];

  const name = new Map(tree.map((e) => [e.entity_code, e.short_name]));
  const total = (m: Map<string, AiFinding>) => ({ count: m.size, amount: [...m.values()].reduce((s, f) => s + Math.abs(f.amount ?? 0), 0) });
  const line = (f: AiFinding, fresh: boolean, gone = false) => ({ entity_code: f.entity_code, short_name: name.get(f.entity_code) ?? f.entity_code, event_date: f.event_date.slice(0, 10), title: f.title, amount_krw: f.amount ?? null, fresh, gone, score: scoreOf(id, f) });
  const added = [...after].filter(([k]) => !before.has(k)).map(([, f]) => line(f, true));
  const removed = [...before].filter(([k]) => !after.has(k)).map(([, f]) => line(f, false, true));
  const kept = [...after].filter(([k]) => before.has(k)).map(([, f]) => line(f, false));
  const order = (a: { score: number; event_date: string }, b: { score: number; event_date: string }): number => b.score - a.score || b.event_date.localeCompare(a.event_date);
  return {
    before: total(before), after: total(after), added: added.length, removed: removed.length,
    sample: [added, removed, kept].flatMap((l) => l.sort(order)).slice(0, 8),
    note: codes.some((c) => now.active(id, c) || next.active(id, c)) ? '이미 처리를 끝낸 건도 함께 센 숫자입니다. 저장한 뒤 점검을 실행하면 새로 잡힌 건이 알림이 됩니다.'
      : '이 범위에는 탐지기가 켜진 법인이 없습니다. 리스크 Pool에 연결된 리스크를 담았는지, 탐지기를 꺼 두지 않았는지 확인해 주세요.',
  };
}
