// What is not needed every day: everything that has no place of its own in the menu.
import type { PlanningView } from '../../server/plan.ts';
import { useData } from './data.ts';
import type { TalkData } from './talk.tsx';
import { Link } from './nav.tsx';
import { fitting } from './plan.tsx';
import { Title } from './top.tsx';

const Row = ({ to, name, note }: { to: string; name: string; note: string }) => (
  <li><Link to={to}><span class="name">{name}<small class="note">{note}</small></span><span class="quiet" aria-hidden="true">›</span></Link></li>
);

export function MorePage() {
  const { data: planning } = useData<PlanningView>('planning');
  const { data: talk } = useData<TalkData>('talk');
  const waiting = fitting(planning?.changes).length;
  return (
    <>
      <Title>More</Title>
      <ul class="rows more">
        <Row to="/recipes" name="Recipes" note="Dishes, and components to cook ahead" />
        <Row to="/ingredients" name="Ingredients" note="Values per 100 g" />
        <Row to="/log" name="Look back" note="Averages and what you ate most" />
      </ul>
      <h2>Settings</h2>
      <ul class="rows more">
        <Row to="/targets" name="Targets and rules" note={waiting ? `${waiting} suggested by Claude` : 'For gym and rest days'} />
        <Row to="/supplements" name="Supplements" note="What to take, and what is left" />
        <Row to="/reminders" name="Reminders" note="On this device, and use without internet" />
        <Row to="/claude" name="Claude" note={talk && !talk.ready ? 'Off' : 'What it may do, and the costs'} />
      </ul>
    </>
  );
}
