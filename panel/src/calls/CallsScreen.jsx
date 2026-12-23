import { useState } from 'react';
import { Counter } from '../components/ui.jsx';
import { relativeDay, shiftDay } from '../lib/calls.js';
import { dayKey } from '../lib/time.js';
import { CancelsView } from './CancelsView.jsx';
import { DayView } from './DayView.jsx';
import { TasksView, useTasks } from './TasksView.jsx';

// #/calls — завтра, #/calls/2026-12-23 — інший день, #/calls/tasks — усі завдання черги дзвінків, #/calls/cancelled — причини скасувань
export function CallsScreen({ api, snap, route, navigate, notify, narrow, now }) {
  const today = dayKey(now);
  const tasks = route[1] === 'tasks';
  const cancels = route[1] === 'cancelled';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(route[1] || '') ? route[1] : shiftDay(today, 1);
  const [taskCount, setTaskCount] = useState(0);
  useTasks(api, tasks ? null : 'active', setTaskCount); // лічильник вкладки, поки відкрито день

  const tab = (selected, label, count, path) => (
    <button type="button" role="tab" aria-selected={selected} className="tab" onClick={() => navigate(path)}>
      {label}<Counter value={count} />
    </button>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="tabs shrink-0" role="tablist" aria-label="Дзвінки">
        {tab(!tasks && !cancels, relativeDay(day, today), tasks || cancels || day !== shiftDay(today, 1) ? 0 : snap.callsLeft, `calls/${day}`)}
        {tab(tasks, 'Усі завдання', taskCount, 'calls/tasks')}
        {tab(cancels, 'Скасування', snap.cancelsLeft, 'calls/cancelled')}
      </div>
      {tasks
        ? <TasksView api={api} snap={snap} now={now} narrow={narrow} notify={notify} onCount={setTaskCount} />
        : cancels ? <CancelsView api={api} snap={snap} now={now} narrow={narrow} notify={notify} />
        : <DayView api={api} snap={snap} day={day} today={today} navigate={navigate} notify={notify} narrow={narrow} now={now} />}
    </div>
  );
}
