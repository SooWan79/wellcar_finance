// 심층 분석: 목표를 적으면 단계별로 조사하고 보고서를 남긴다. #agent와 #report-번호를 맡는다.
import { useEffect } from 'react';
import { useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { Home } from './home.tsx';
import { Live } from './live.tsx';
import { ReportPage } from './report.tsx';
import { agentJob, goalText } from './text.tsx';
import './agent.css';

export default function Agent() {
  const { page, id, q } = useRoute();
  const { session } = useSession();
  const job = agentJob.use();
  const mine = job?.ask.user === session.user!.id;
  useEffect(() => { if (job && !mine) agentJob.clear(); }, [job, mine]);
  // 다른 화면이 목표를 적어 보낼 수 있다(#agent?goal=…)
  const given = q.get('goal');
  useEffect(() => { if (given) goalText.set(given); }, [given]);
  if (page === 'report' && id) return <ReportPage id={id} />;
  return job && mine ? <Live job={job} /> : <Home />;
}
