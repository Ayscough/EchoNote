// Calendar days are local civil dates. Do not parse them as UTC instants.
function dateOnly(day: string) {
  return new Date(day + "T12:00:00");
}

function key(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((value, index) => String(value).padStart(index === 0 ? 4 : 2, "0")).join("-");
}

export function moveDay(day: string, offset: number) {
  const date = dateOnly(day);
  date.setDate(date.getDate() + offset);
  return key(date);
}

export function moveMonth(day: string, offset: number) {
  const date = dateOnly(day);
  const wanted = date.getDate();
  date.setMonth(date.getMonth() + offset + 1, 0);
  date.setDate(Math.min(wanted, date.getDate()));
  return key(date);
}

export function monthDays(day: string) {
  const first = dateOnly(day.slice(0, 7) + "-01");
  const leading = (first.getDay() + 6) % 7;
  const last = new Date(first.getTime());
  last.setMonth(first.getMonth() + 1, 0);
  const cells = Math.ceil((leading + last.getDate()) / 7) * 7;
  first.setDate(1 - leading);
  return Array.from({length: cells}, () => {
    const current = key(first);
    first.setDate(first.getDate() + 1);
    return current;
  });
}

export function tasksByDay<T extends {due: string; planned_for: string; done: boolean}>(items: T[]) {
  const days = new Map<string, T[]>();
  for (const item of items) {
    // A plan is a separate commitment. A shared plan and due date is one entry.
    for (const day of new Set([item.due, item.planned_for])) {
      if (!day) continue;
      const group = days.get(day);
      if (group) group.push(item);
      else days.set(day, [item]);
    }
  }
  for (const [day, rows] of days) {
    rows.sort((a,b) => Number(a.done) - Number(b.done) || Number(b.due === day) - Number(a.due === day));
  }
  return days;
}
