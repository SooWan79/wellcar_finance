import { PAGES } from '../../shell/nav.ts';
import { Empty, PageHead } from '../../ui/index.ts';

export default function Page() {
  return <><PageHead title={PAGES.connect.name} /><Empty title="아직 만들지 않은 화면입니다" icon={PAGES.connect.icon} /></>;
}
