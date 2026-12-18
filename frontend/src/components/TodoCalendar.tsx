import { useMemo, useRef, type KeyboardEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { monthDays, moveDay, moveMonth, tasksByDay } from "../lib/calendar";
import type { Todo } from "../lib/todos";
import { Button } from "./ui/primitives";
import "./todo-calendar.css";

const weekdays = ["一", "二", "三", "四", "五", "六", "日"];
const offsets: Record<string, number> = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7};

type Props = {
  selected: string;
  today: string;
  tasks: Todo[];
  filtered: boolean;
  select: (date: string) => void;
  add: () => void;
  renderAgenda: (rows: Todo[]) => ReactNode;
};

function status(task: Todo, date: string, today: string) {
  if (task.done) return "已完成";
  if (task.due !== date) return "计划";
  return date < today ? "逾期" : "截止";
}

export function TodoCalendar({selected, today, tasks, filtered, select, add, renderAgenda}: Props) {
  const days = useMemo(() => monthDays(selected), [selected]);
  const index = useMemo(() => tasksByDay(tasks), [tasks]);
  const grid = useRef<HTMLDivElement>(null);
  const rows = index.get(selected) ?? [];
  const [year, month, day] = selected.split("-").map(Number);
  const weekday = weekdays[days.indexOf(selected) % 7];

  function navigate(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const next = e.key in offsets ? moveDay(selected, offsets[e.key])
      : e.key === "PageUp" ? moveMonth(selected, -1)
      : e.key === "PageDown" ? moveMonth(selected, 1) : null;
    if (!next) return;
    e.preventDefault();
    select(next);
    requestAnimationFrame(() => grid.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus());
  }

  return <section className="todo-month" aria-label="待办日历">
    <div className="min-w-0">
      <div className="flex h-8 items-center gap-1">
        <h2 className="mr-auto text-[18px] font-semibold tracking-tight" aria-live="polite">{year} 年 {month} 月</h2>
        <Button variant="ghost" size="icon" aria-label="上个月" onClick={() => select(moveMonth(selected, -1))}><ChevronLeft size={16}/></Button>
        <Button variant="secondary" size="xs" onClick={() => select(today)}>今天</Button>
        <Button variant="ghost" size="icon" aria-label="下个月" onClick={() => select(moveMonth(selected, 1))}><ChevronRight size={16}/></Button>
      </div>
      <div className="todo-week" aria-hidden>{weekdays.map(name => <span key={name}>{name}</span>)}</div>
      <div className="todo-days" ref={grid} role="group" aria-label="选择日期">
        {days.map(date => {
          const list = index.get(date) ?? [];
          return <button type="button" key={date} className="todo-date"
            aria-pressed={date === selected} aria-current={date === today ? "date" : undefined}
            aria-label={date + "，" + list.length + " 项待办"}
            tabIndex={date === selected ? 0 : -1}
            data-outside={date.slice(0, 7) !== selected.slice(0, 7)}
            onClick={() => select(date)} onKeyDown={navigate}
            title={list.slice(0,5).map(t => status(t,date,today) + " · " + t.task).join("\n")}>
            <span className="todo-date-head">
              <time dateTime={date}>{Number(date.slice(8))}</time>
              {list.length > 2 && <span className="text-[10px] text-[var(--ink-secondary)]">+{list.length-2}</span>}
            </span>
            {list.slice(0,2).map(t => <span className="todo-mark" data-status={status(t,date,today)} key={t.job_id+":"+t.id}>
              <i/><span className="truncate">{t.task}</span>
            </span>)}
          </button>;
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
        {["计划", "截止", "逾期", "已完成"].map(name =>
          <span key={name} className="todo-mark" data-status={name}><i/>{name}</span>)}
      </div>
    </div>
    <div className="todo-agenda">
      <div className="flex h-8 items-center gap-2">
        <h3 className="text-[15px] font-semibold" aria-live="polite">{selected === today ? "今天 · " : ""}{month} 月 {day} 日</h3>
        <span className="text-[12px] text-[var(--ink-secondary)]">周{weekday}</span>
        <Button size="icon" variant="ghost" className="ml-auto" onClick={add} title="为这一天新建待办" aria-label="为这一天新建待办"><Plus size={16}/></Button>
      </div>
      {rows.length > 0 ? <div className="mt-4 space-y-4">{renderAgenda(rows)}</div>
        : <div className="py-10 text-center text-[13px] text-[var(--ink-secondary)]">
          <p>{filtered ? "这一天没有匹配的待办" : "这一天还没有安排"}</p>
          <Button size="sm" variant="ghost" className="mt-2 text-[var(--accent)]" onClick={add}><Plus size={14}/>添加待办</Button>
        </div>}
    </div>
  </section>;
}
