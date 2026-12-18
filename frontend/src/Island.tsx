import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, ChevronDown, Mic, Pause, Play, Plus, Square, X } from "lucide-react";
import { invokeDesktop } from "./desktop";
import { useTodos } from "./lib/todos";
import type { CaptureMode } from "./types";
import "./island.css";

type Props = {
  accent:string; width:number; levels:number[]; label:string; mode:CaptureMode;
  supported:boolean; synced:boolean; recording:boolean; canSelect:boolean;
  time:string; statusTitle:string; state:{status:string; message:string};
  send:(type:string)=>void; action:(type:string)=>void; start:()=>void;
  select:(mode:CaptureMode)=>void; fallback:()=>void;
};

export default function Island(p:Props) {
  const todos = useTodos(false, () => {});
  const tasks = todos.items.filter(t => !t.done && (t.due===todos.today || t.planned_for===todos.today));
  const [placement, setPlacement] = useState(0);
  const [open,setOpen] = useState(false);
  const [editing,setEditing] = useState(false);
  const [draft,setDraft] = useState("");
  const [discard,setDiscard] = useState(false);
  const [failure,setFailure] = useState(false);
  const timer = useRef(0);
  const inside = useRef(false);
  const status = p.state.status;
  const paused = status==="paused";
  const error = status==="error";
  const title = p.recording ? paused ? "已暂停" : "录音中" : status==="idle" ? "准备录音" : p.statusTitle;
  const cancelTimer = () => window.clearTimeout(timer.current);
  const close = () => {
    cancelTimer(); setEditing(false); setDiscard(false); setOpen(false);
  };
  const expand = () => { cancelTimer(); setOpen(true); };
  useEffect(() => {
    const show = () => { inside.current=false; close(); setPlacement(n=>n+1); void todos.refresh(); };
    show();
    window.addEventListener("meeting-recorder-show", show);
    return () => { cancelTimer(); window.removeEventListener("meeting-recorder-show", show); };
  },[todos.refresh]);
  // AppKit keeps a fixed backing surface. Only the interactive region changes.
  useLayoutEffect(() => {
    void invokeDesktop("recorder_window_action", {action: open ? "panel" : "island", width: p.width})
      .catch(() => { if ("__TAURI__" in window) p.fallback(); });
  },[open,p.width,placement]);
  useEffect(() => {
    if (!open) return;
    // The show event and todo channel already keep this panel up to date.
    const key = (e:KeyboardEvent) => {if (e.key==="Escape") close();};
    window.addEventListener("keydown",key);
    return () => window.removeEventListener("keydown",key);
  },[open]);

  const enter = () => {
    if (inside.current) return;
    inside.current = true;
    cancelTimer();
    if (!open) timer.current = window.setTimeout(expand, 200);
  };
  const leave = () => {
    inside.current = false;
    cancelTimer();
    if (!editing) timer.current = window.setTimeout(close, 500);
  };
  useEffect(() => {
    window.addEventListener("echo-island-enter", enter);
    window.addEventListener("echo-island-leave", leave);
    return () => {
      window.removeEventListener("echo-island-enter", enter);
      window.removeEventListener("echo-island-leave", leave);
    };
  }, [open, editing]);
  useEffect(() => { if (!p.recording) setDiscard(false); },[p.recording]);
  const wave = (n:number) => <div className="en-wave" aria-hidden>{Array.from({length:n},(_,i)=>{
    const position = (n === 7 ? i / 6 : Math.abs(i - 15) / 15) * (p.levels.length - 1);
    const sample = Math.floor(position);
    const frac = position - sample;
    const level = (p.levels[sample] || 0) * (1-frac) + (p.levels[sample+1] || 0) * frac;
    const h=status==="recording" ? Math.min(1,level*1.3) : 0;
    const base=n===7 ? [4,8,13,7,16,9,4][i] : 3;
    return <i key={i} style={{height:status==="recording" ? 3+h*(n===7?14:26*(1-0.45*Math.abs(i-15)/15)) : base}}/>;
  })}</div>;
  return <main className="en-dock" data-active={open} style={{"--compact":p.width+"px","--island-action":p.accent} as React.CSSProperties}
    onPointerEnter={enter} onPointerLeave={leave}>
    <div className="en-clip">
    <button className="en-mini" onClick={expand} aria-label="展开录音与待办" tabIndex={open?-1:0}>
      <span>{p.recording || error ? <b className={paused?"paused":""}/> : <Mic size={13}/>}{wave(7)}</span>
      <span>{p.recording?p.time:p.statusTitle==="EchoNote"?"待办 "+tasks.length:p.statusTitle}</span>
    </button>
    <div className="en-body" inert={!open}>
      <section className="en-record">
        <header><b className={paused?"paused":p.recording||error?"live":""}/>{title}
          <button title="返回主窗口" aria-label="返回主窗口" onClick={()=>{cancelTimer();p.action("open_main");}}><ArrowUpRight size={16}/></button>
        </header>
        <strong>{p.recording?p.time:"00:00"}</strong>
        {error ? <div className="en-error" title={p.state.message}>{p.state.message}</div> : wave(31)}
        <footer>
          {p.recording ? discard ? <>
            <button onClick={()=>setDiscard(false)}>保留</button>
            <button className="en-danger" onClick={()=>{p.send("cancel");setDiscard(false);}}>丢弃录音</button>
          </> : <>
            <button aria-label="取消录音" title="取消录音" onClick={()=>setDiscard(true)}><X size={14}/></button>
            <button aria-label={paused?"继续":"暂停"} onClick={()=>p.send("toggle")}>{paused?<Play size={14}/>:<Pause size={14}/>}</button>
            <button className="en-stop" title="完成并转写" aria-label="完成并转写" onClick={()=>p.send("finish")}><Square size={12} fill="currentColor"/></button>
          </> : <>
            <label>{p.synced?p.label:"连接中"}<ChevronDown size={11}/>
              <select aria-label="录音来源" value={p.mode} disabled={!p.canSelect||!p.synced}
                onChange={e=>p.select(e.target.value as CaptureMode)}>
                <option value="mic">麦克风</option><option value="system" disabled={!p.supported}>系统内录</option>
                <option value="dual" disabled={!p.supported}>双录</option>
              </select>
            </label>
            {error ? <button onClick={()=>p.state.message.includes("保存失败")?p.send("retry"):p.action("open_main")}>处理</button>
              : <button className="en-start" disabled={!p.canSelect||!p.synced} aria-label="开始录音" title="开始录音" onClick={p.start}><Mic size={17}/></button>}
          </>}
        </footer>
      </section>
      <section className="en-tasks">
        <header>今日待办 <small>{tasks.length}</small>
          <button aria-label={editing?"取消添加":"添加待办"} onClick={()=>setEditing(!editing)}>{editing?<X size={16}/>:<Plus size={17}/>}</button>
        </header>
        {editing && <form onSubmit={async e=>{
          e.preventDefault(); if(!draft.trim()||todos.busy)return;
          const ok = await todos.change(null,{task:draft.trim(),owner:"",deadline:todos.today});
          setFailure(!ok);if(ok){setDraft("");setEditing(false);if(!inside.current)close();}
        }}>
          <input autoFocus placeholder="添加到今天" aria-label="任务名称" maxLength={4000} value={draft} onChange={e=>setDraft(e.target.value)}/>
          <button aria-label="保存待办" disabled={!draft.trim()||todos.busy}><Check size={15}/></button>
        </form>}
        <div className="en-list">
          {todos.error||failure ? <button onClick={()=>{setFailure(false);void todos.refresh();}}>{todos.error||"保存失败，点击刷新"}</button>
            : !tasks.length ? <p>今天暂无待办</p> : tasks.map(t=>
            <button key={t.job_id+":"+t.id} title={t.task} disabled={todos.busy}
              onClick={async()=>setFailure(!await todos.change(t,{done:true}))}>
              <i><Check size={10}/></i><span>{t.task}</span>
              {t.due && t.due!==todos.today && <small>{t.due.slice(5).replace("-","/")}</small>}
            </button>)}
        </div>
      </section>
    </div>
    </div>
  </main>;
}
