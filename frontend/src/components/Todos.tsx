import { toast } from "sonner";
import { invokeDesktop } from "../desktop";
import { TodoCalendar } from "./TodoCalendar";
import { Segments } from "./ui/Motion";
import { useEffect, useState } from "react";
import { ArrowUpRight, Bell, CalendarDays, CalendarPlus, CheckCircle2, ChevronRight, Circle, Inbox, List, Sun, PanelLeftOpen, Plus, Search, Trash2 } from "lucide-react";
import { startMainWindowDrag, toggleMainWindowMaximize } from "../lib/api";
import { localDay, type Todo, type TodoModel } from "../lib/todos";
import { cn } from "../lib/utils";
import { Button, MacDialog, MacDialogTitle, MacDialogContent, MacDialogDescription, MacSwitch, MacPopover, MacPopoverTrigger, MacPopoverContent } from "./ui/primitives";

type Props = {
  model: TodoModel;
  openMeeting: (row: Todo) => void;
  initialTab?: TodoTab;
  openAll?: (tab?: TodoTab) => void;
  collapsed?: boolean;
  expand?: () => void;
};
const field = "h-8 rounded-[7px] border border-[var(--hairline-strong)] bg-[var(--surface-canvas)] px-2.5 text-[13px] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--accent)]";
const small = "text-[11.5px] text-[var(--ink-secondary)]";
const tabs = ["未完成", "今天", "逾期", "未来 7 天", "待定日期", "已完成", "待确认"] as const;

export type TodoTab = typeof tabs[number];

function CalendarImport({row, date, dirty}: {row: Todo; date: string; dirty: boolean}) {
  const [opening, setOpening] = useState(false);
  const dates = [...new Set([row.planned_for, row.due].filter(Boolean))];
  const [target, setTarget] = useState(dates.includes(date) ? date : dates[0]);
  if (!dates.length) return null;
  async function openCalendar() {
    setOpening(true);
    try {
      await invokeDesktop("add_todo_to_calendar", {
        title: row.task, date: target, taskKey: JSON.stringify([row.job_id, row.id]),
      });
      toast.info("请在 Mac 日历中确认导入");
    } catch (reason) {
      toast.error("打开日历失败 · " + String(reason));
    } finally {
      setOpening(false);
    }
  }
  return <div className="border-t border-[var(--hairline)] pt-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button size="sm" variant="secondary" disabled={opening || dirty} onClick={() => void openCalendar()}>
        <CalendarPlus size={14}/>{opening ? "正在打开…" : "加入 Mac 日历"}
      </Button>
      {dates.length > 1 ? <select className={field} aria-label="导入日期" value={target} onChange={e => setTarget(e.target.value)}>
        {dates.map(day => <option key={day} value={day}>{day === row.due ? "截止" : "计划"} · {day}</option>)}
      </select> : <span className={small}>{target} · 全天</span>}
    </div>
    <p className={cn(small,"mt-2")}>{dirty ? "请先保存改动，再导入日历。" : "仅导入这项全天日程，后续修改不会自动同步。"}</p>
  </div>;
}

function Editor({model, row, close, date}: {date: string; model: TodoModel; row: Todo | null; close: () => void}) {
  const [task, setTask] = useState(row?.task ?? "");
  const [owner, setOwner] = useState(row?.owner ?? "");
  const [due, setDue] = useState(row ? row.due : date);
  const [plan, setPlan] = useState(row?.planned_for ?? "");
  const [changed, setChanged] = useState(!row);
  const [confirm, setConfirm] = useState(false);
  const schedule = (value:string) => {setDue(value); setChanged(true);};
  return <MacDialog open onOpenChange={open => {if (!open && !model.busy) close();}}>
    <MacDialogContent>
      <MacDialogTitle className="text-[16px] font-semibold">{row ? "编辑待办" : "新建待办"}</MacDialogTitle>
      <MacDialogDescription className={cn(small,"mt-1 break-words")}>
        {row?.job_id ? "更改将同步至纪要 · " + row.source : "个人待办保存在本机"}
      </MacDialogDescription>
      <form className="mt-4 space-y-4" onSubmit={async e => {
        e.preventDefault();
        if (confirm || !task.trim()) return;
        const patch = {
          ...(!row || row.task !== task.trim() ? {task: task.trim()} : {}),
          ...(!row || row.owner !== owner.trim() ? {owner: owner.trim()} : {}),
          ...(changed ? {deadline: due} : {}),
          ...(plan !== (row?.planned_for ?? "") ? {planned_for: plan} : {}),
        };
        if (!Object.keys(patch).length || await model.change(row, patch)) close();
      }}>
        <label className={cn(small,"grid gap-1.5")}>任务
          <textarea autoFocus required rows={3} maxLength={4000} placeholder="需要完成什么？" value={task}
            onChange={e => setTask(e.target.value)} className={cn(field,"h-auto resize-y py-2 leading-relaxed")}/>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className={cn(small,"grid gap-1.5")}>负责人
            <input className={cn(field,"min-w-0 w-full")} value={owner} maxLength={1000} placeholder="可选" onChange={e => setOwner(e.target.value)}/>
          </label>
          <label className={cn(small,"grid gap-1.5")}>截止日期
            <input className={cn(field,"min-w-0 w-full")} type="date" value={due} onChange={e => schedule(e.target.value)}/>
          </label>
        </div>
        {row?.deadline && row.deadline !== row.due && <p className={small}>
          纪要原文「{row.deadline}」{row.due ? " · 按 " + row.anchor + " 推算，可调整" : " · 日期待确认"}
        </p>}
        <div className="flex gap-1.5">{["今天","明天","一周后","不设日期"].map((label,i) =>
          <Button key={label} type="button" variant="secondary" size="xs"
            onClick={() => schedule(i === 3 ? "" : localDay([0,1,7][i]))}>{label}</Button>)}</div>
        <div className="flex items-center gap-3">
          <label className={cn(small,"flex items-center gap-2")}>计划日期
            <input type="date" className={field} value={plan} onChange={e => setPlan(e.target.value)}/>
          </label>
          {plan ? <Button type="button" variant="ghost" size="xs" onClick={() => setPlan("")}>清除计划</Button>
            : <span className={small}>可选，保留原截止日期</span>}
        </div>
        {model.mac && row && !confirm && <CalendarImport row={row} date={date}
          dirty={row.task !== task.trim() || row.due !== due || row.planned_for !== plan}/>}
        {confirm ? <div className="space-y-3">
          <p className="text-xs text-[var(--danger)]">{row?.job_id ? "移回待确认？原会议纪要和截止日期将保留。" : "确定删除这项待办？"}</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setConfirm(false)}>返回</Button>
            <Button type="button" variant="danger" disabled={model.busy}
              onClick={async () => {if (await model.change(row,row?.job_id ? {todo_state:"pending"} : {remove:true})) close();}}>{row?.job_id ? "移回待确认" : "确定删除"}</Button>
          </div>
        </div> : <div className="flex items-center gap-2">
          {row && <Button type="button" variant="danger-ghost" size="icon" aria-label={row.job_id ? "移回待确认" : "删除待办"} onClick={() => setConfirm(true)}><Trash2 size={15}/></Button>}
          <div className="flex-1"/>
          <Button type="button" variant="ghost" onClick={close}>取消</Button>
          <Button variant="primary" type="submit" disabled={!task.trim() || model.busy}>{row ? "保存" : "添加待办"}</Button>
        </div>}
      </form>
    </MacDialogContent>
  </MacDialog>;
}

export function Todos({model, openMeeting, openAll, collapsed, expand, initialTab}:Props) {
  const {today,items,busy,suggestions} = model;
  const [tab, setTab] = useState<TodoTab>(initialTab ?? "未完成");
  const [query,setQuery] = useState("");
  const [edit,setEdit] = useState<Todo | null | undefined>();
  const [person, setPerson] = useState("");
  const home = !!openAll;
  const [calendar, setCalendar] = useState(false);
  const [selectedDate, setSelectedDate] = useState(today);
  const reviewing = !calendar && tab === "待确认";
  const source = reviewing ? suggestions : items;
  useEffect(() => {
    if (person && !source.some(item => item.owner === person)) setPerson("");
  }, [source,person]);
  const week = localDay(7);
  const tomorrow = localDay(1);
  const people = Array.from(new Set(source.map(t => t.owner).filter(Boolean))).sort();
  useEffect(() => {
    if (home) return;
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n" && !document.querySelector('[role="dialog"]')) {
        e.preventDefault();
        if (edit === undefined) setEdit(null);
      }
    };
    window.addEventListener("keydown",handler);
    return () => window.removeEventListener("keydown",handler);
  }, [home,edit]);

  const active = items.filter(t => !t.done);
  const todayItems = items.filter(t => t.due === today || t.planned_for === today);
  const day = todayItems.filter(t => !t.done).sort(byDate);
  const late = active.filter(t => t.due && t.due < today);
  const soon = active.filter(t => t.due > today && t.due <= week);
  const lists: Record<TodoTab, Todo[]> = {
    "未完成": active, "今天": day, "逾期": late, "未来 7 天": soon,
    "待定日期": active.filter(t => !t.due && !t.planned_for), "已完成": items.filter(t => t.done), "待确认": suggestions,
  };
  const meetingGroups = (rows: Todo[]) => {
    const groups = new Map<string, Todo[]>();
    for (const task of rows) {
      const group = groups.get(task.job_id);
      if (group) group.push(task);
      else groups.set(task.job_id, [task]);
    }
    return [...groups.entries()];
  };
  const heading = (first: Todo, count: number) => (
    <h3 className={cn(small,"flex min-w-0 items-center gap-2 font-medium")}>
      {first.job_id ? <button type="button" title={first.source} onClick={() => openMeeting(first)}
        className="flex min-w-0 cursor-pointer items-center gap-1 hover:text-[var(--accent)]">
        <span className="truncate">{first.source}</span><ArrowUpRight className="shrink-0" size={12}/>
      </button> : "个人待办"}
      {!home && <span className="tabular-nums shrink-0">{count} 项</span>}
    </h3>
  );
  const suggestion = (t: Todo) => (
    <div key={t.id} className="flex items-center gap-3 px-3 py-3 flex-wrap">
      <button className="min-w-0 flex-[1_1_180px] text-left cursor-pointer hover:text-[var(--accent)]"
        title="查看原纪要" onClick={() => openMeeting(t)}>
        <span className="block text-[13px] leading-5 font-medium break-words">{t.task}</span>
        <span className={cn(small, "mt-1 block break-words")}>
          {t.owner || "未指定负责人"} · {t.deadline ? "截止 " + t.deadline : "无截止日期"}
          {t.due && t.due !== t.deadline && "（" + t.due + "）"}
        </span>
      </button>
      <div className="ml-auto flex items-center gap-1.5">
        <Button variant="ghost" size="xs" disabled={busy} title="保留在纪要中，可从纪要重新加入"
          onClick={() => void model.change(t,{todo_state:"dismissed"})}>忽略</Button>
        {t.due !== today && <Button variant="secondary" size="xs" disabled={busy} title="加入待办并安排今天，保留原截止日期"
          onClick={() => void model.change(t,{todo_state:"accepted",planned_for:today})}>安排今天</Button>}
        <Button variant="primary" size="xs" disabled={busy}
          onClick={() => void model.change(t,{todo_state:"accepted"})}>加入待办</Button>
      </div>
    </div>
  );
  const row = (t: Todo) => {
    const late = !t.done && t.due && t.due < today;
    const label = t.due === today ? "今天" : t.due === tomorrow ? "明天" :
      t.due ? (t.due.slice(0,4) === today.slice(0,4) ? t.due.slice(5) : t.due).replaceAll("-","/") : t.deadline || "未设日期";
    return <div key={t.job_id + ":" + t.id} className="group flex items-start gap-2 px-2.5 py-2.5 transition-colors hover:bg-[var(--surface-hover)]">
      <button type="button" role="checkbox" aria-checked={t.done} disabled={busy} aria-label={t.task}
        onClick={() => void model.change(t,{done: !t.done})}
        className="shrink-0 cursor-pointer p-0.5 text-[var(--ink-tertiary)] hover:text-[var(--accent)] active:scale-90 transition-transform">
        {t.done ? <CheckCircle2 size={16} className="text-[var(--ok)]"/> : <Circle size={16}/>}
      </button>
      <div className="min-w-0 flex-1">
        <button className={cn("block w-full text-left text-[13px] leading-5 font-medium break-words cursor-pointer hover:text-[var(--accent)]", home && "line-clamp-2 text-[14px]",t.done && "line-through text-[var(--ink-tertiary)]")}
          title={t.task} onClick={() => setEdit(t)}>{t.task}</button>
        {!home && ((t.planned_for && t.planned_for !== t.due) || (calendar && t.due)) &&
          <div className={cn(small, "mt-0.5 flex flex-wrap gap-x-2")}>
            {t.planned_for && t.planned_for !== t.due && <span>
              计划 {t.planned_for === today ? "今天" : t.planned_for.replaceAll("-","/")}
            </span>}
            {calendar && t.due && <span className={cn(late && "text-[var(--danger)]")}>{late ? "逾期" : "截止"} {label}</span>}
          </div>}
        {!home && (t.owner || t.job_id) && <div className={cn(small,"mt-0.5 flex items-center gap-2")}>
          {t.owner && <span className="truncate" title={t.owner}>{t.owner}</span>}
          {t.job_id && <button className="shrink-0 cursor-pointer hover:text-[var(--accent)]" onClick={() => openMeeting(t)}>
            定位到纪要
          </button>}
        </div>}
      </div>
      {!calendar && !t.done && t.due !== today && (!home || t.planned_for === today) &&
        <Button size="icon-sm" variant="ghost" disabled={busy} aria-pressed={t.planned_for === today}
          title={t.planned_for === today ? "移出今天，保留待办" : "安排今天，保留截止日期"}
          aria-label={t.planned_for === today ? "移出今天" : "安排今天"}
          className={cn("shrink-0", t.planned_for === today && "text-[var(--accent)] bg-[var(--accent-soft)]")}
          onClick={() => void model.change(t,{planned_for:t.planned_for === today ? "" : today})}><Sun size={14}/></Button>}
      {!calendar && (!home || (t.due && t.due !== today)) && <button onClick={() => setEdit(t)} title={t.deadline || "设置截止日期"}
        className={cn("shrink-0 max-w-[27%] truncate rounded-md px-1.5 leading-5 text-[11.5px] tabular-nums hover:bg-[var(--surface-active)] cursor-pointer",
          late ? "text-[var(--danger)] bg-[var(--danger-soft)]" : t.due === today && !t.done ? "text-[var(--accent)] bg-[var(--accent-soft)]" : "text-[var(--ink-secondary)]")}>{late && "逾期 "}{label}{home && !late && "截止"}</button>}
    </div>;
  };
  const editor = edit !== undefined && <Editor model={model} date={calendar ? selectedDate : today} row={edit} close={() => setEdit(undefined)}/>;
  const retry = model.error && <button className="text-xs text-[var(--danger)]" onClick={() => void model.refresh()}>{model.error}</button>;
  if (openAll) {
    const completed = todayItems.length - day.length;
    const meetings = new Set(suggestions.map(t => t.job_id)).size;
    return <section className="space-y-3" aria-label="今日待办">
      <div className="flex items-center gap-2">
        <h2 className="text-[18px] font-semibold tracking-tight">今日待办</h2>
        {todayItems.length > 0 && <span className={cn(small, "tabular-nums")}>已完成 {completed} / {todayItems.length}</span>}
        <Button size="sm" variant="ghost" className="ml-auto text-[var(--accent)]" onClick={() => setEdit(null)}>
          <Plus size={14}/>新建待办
        </Button>
      </div>
      {retry || <div className="overflow-hidden rounded-[14px] border border-[var(--hairline)]">
        {day.length ? meetingGroups(day.slice(0,5)).map(([id,rows]) =>
          <div key={id} className="border-b border-[var(--hairline)] px-1.5 pb-1">
            <div className="px-3 pt-3 pb-0.5">{heading(rows[0], rows.length)}</div>
            {rows.map(row)}
          </div>
        ) : <div className="flex min-h-[152px] flex-col items-center justify-center gap-2 px-3 py-6 text-center">
          <div className="mb-1 rounded-full bg-[var(--accent-soft)] p-2.5 text-[var(--accent)]">
            {completed ? <CheckCircle2 size={22}/> : <Sun size={22}/>}
          </div>
          <p className="text-[14px] font-medium">{completed ? "今天的待办都完成了" : "今天还没有安排"}</p>
          <p className="text-[12px] text-[var(--ink-secondary)]">
            {completed ? "可以去待办里回顾已完成的事项。" : "新建一项待办，或从会议纪要中挑选今天要做的事。"}
          </p>
        </div>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-[var(--surface-sidebar)]/50 px-4 py-2.5 text-[12px]">
          {late.length > 0 && <button onClick={() => openAll("逾期")} className="cursor-pointer text-[var(--danger)]">已逾期 {late.length}</button>}
          {soon.length > 0 && <button onClick={() => openAll("未来 7 天")} className="cursor-pointer text-[var(--ink-secondary)] hover:text-[var(--accent)]">未来 7 天截止 {soon.length}</button>}
          {day.length > 5 && <button className="cursor-pointer text-[var(--accent)]" onClick={() => openAll("今天")}>今天还有 {day.length-5} 项</button>}
          <button className="ml-auto inline-flex cursor-pointer items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--accent)]"
            onClick={() => openAll()}>全部待办<ChevronRight size={13}/></button>
        </div>
      </div>}
      {!retry && meetings > 0 && <button className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-[13px] text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)]"
        onClick={() => openAll("待确认")}>
        <Inbox size={16} className="text-[var(--accent)]"/>
        {meetings} 场会议有行动项待确认
        <span className="ml-auto inline-flex items-center text-[12px] text-[var(--accent)]">去挑选<ChevronRight size={14}/></span>
      </button>}
      {editor}
    </section>;
  }
  const search = query.trim().toLowerCase();
  const matches = (t: Todo) => (!person || t.owner === person) &&
    [t.task,t.owner,t.source,t.deadline,t.planned_for].join(" ").toLowerCase().includes(search);
  const visible = calendar ? [] : meetingGroups(lists[tab].filter(matches).sort(byDate));
  if (reviewing) visible.sort((a,b) => b[1][0].anchor.localeCompare(a[1][0].anchor));
  const renderGroups = (groups: [string, Todo[]][]) => groups.map(([id, rows]) => (
    <section key={id} className="space-y-2">
      {heading(rows[0], rows.length)}
      <div className="rounded-xl border border-[var(--hairline)] divide-y divide-[var(--hairline)] overflow-hidden">
        {rows.map(reviewing ? suggestion : row)}
      </div>
    </section>
  ));
  return <main className="flex h-full flex-1 min-w-0 flex-col bg-[var(--surface-canvas)]">
    <header onMouseDown={startMainWindowDrag} onDoubleClick={toggleMainWindowMaximize}
      className={cn("h-[48px] shrink-0 px-5 flex items-center gap-2 border-b border-[var(--hairline)]",collapsed && model.mac && "pl-[82px]")}>
      {collapsed && <Button size="icon" variant="ghost" aria-label="展开侧栏" onClick={expand}><PanelLeftOpen size={15}/></Button>}
      <h1 className="text-[13px] font-semibold">待办事项</h1>
      <span className={small}>{reviewing ? suggestions.length + " 项待确认" : active.length + " 项未完成"}</span>
      <div className="flex-1"/>
      {model.mac && <MacPopover>
        <MacPopoverTrigger asChild><Button size="icon" variant="ghost" aria-label="提醒设置"><Bell size={15} className={model.reminders ? "text-[var(--accent)]" : ""}/></Button></MacPopoverTrigger>
        <MacPopoverContent className="w-[260px] p-3">
          <div className="flex items-center justify-between text-[13px]">每日待办提醒<MacSwitch ariaLabel="每日待办提醒" checked={model.reminders} onCheckedChange={v => void model.setReminders(v)}/></div>
          <p className={cn(small,"mt-2 leading-relaxed")}>每天 09:00 后，EchoNote 运行时发送一次系统通知，仅显示今日截止和逾期数量。请允许 macOS 脚本编辑器通知。</p>
        </MacPopoverContent>
      </MacPopover>}
      <Button size="sm" variant="primary" title="新建待办 ⌘N" onClick={() => setEdit(null)}><Plus size={14}/>新建待办</Button>
    </header>
    <div className="flex-1 overflow-auto [container-type:inline-size]">
      <div className={cn("mx-auto p-6 space-y-5", calendar ? "todo-calendar-view max-w-[1220px]" : "max-w-[880px]")}>
        <div className="flex gap-2">
          <Segments value={calendar ? "日历" : "列表"} label="待办视图"
            className="inline-flex shrink-0 rounded-[7px] bg-[var(--surface-subtle)] p-[2px]">
            <Button size="sm" variant="ghost" onClick={() => setCalendar(false)} aria-pressed={!calendar}
              className={cn(!calendar && "text-[var(--ink-primary)]")}><List size={14}/>列表</Button>
            <Button size="sm" variant="ghost" onClick={() => setCalendar(true)} aria-pressed={calendar}
              className={cn(calendar && "text-[var(--ink-primary)]")}><CalendarDays size={14}/>日历</Button>
          </Segments>
          <div className="relative flex-1 min-w-0">
            <Search size={14} className="absolute left-2.5 top-2 text-[var(--ink-tertiary)]"/>
            <input type="search" aria-label="搜索待办" value={query} onChange={e=>setQuery(e.target.value)}
              placeholder="搜索待办、负责人或会议" className={cn(field,"w-full pl-8")}/>
          </div>
          <select className={cn(field,"max-w-[35%]")} aria-label="负责人筛选" value={person} onChange={e=>setPerson(e.target.value)}>
            <option value="">全部负责人</option>{people.map(p => <option key={p}>{p}</option>)}
          </select>
        </div>
        {calendar ? retry || <TodoCalendar selected={selectedDate} today={today} tasks={items.filter(matches)}
          filtered={!!(search || person)} select={setSelectedDate} add={() => setEdit(null)}
          renderAgenda={rows => renderGroups(meetingGroups(rows))}/>
          : <>
        <Segments value={tab} label="待办筛选" className="en-filter flex gap-1 flex-wrap">{tabs.map(label =>
          <Button key={label} size="sm" variant="ghost" onClick={()=>setTab(label)} aria-pressed={tab===label}
            className={cn(tab===label && "text-[var(--accent)] font-semibold")}>{label}{label === "待确认" && suggestions.length > 0 && " · " + suggestions.length}</Button>)}</Segments>
        {reviewing && <p className={small}>AI 提取的行动项只在确认后加入待办。忽略的事项仍可在原纪要中找回。</p>}
        {retry || (visible.length ? renderGroups(visible) : <div className="py-16 text-center text-[13px] text-[var(--ink-secondary)]">
          <CalendarDays className="mx-auto mb-3 opacity-60" size={28}/>
          {query || person ? "没有匹配的待办" : reviewing ? "没有待确认的会议行动项" : "这里暂时没有待办"}
        </div>)}
        </>}
      </div>
    </div>
    {editor}
  </main>;
}

function byDate(a: Todo,b: Todo) {
  return (a.due || "9999-12-31").localeCompare(b.due || "9999-12-31");
}
