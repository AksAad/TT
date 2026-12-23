import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { request } from "../api/client";
import { Markdown } from "./Markdown";

type Source = {range:Range;text:string;context:string;source:string;accountId?:string};
type Turn = {role:"user"|"assistant";content:string};
const excluded="input,textarea,select,button,[contenteditable],.selection-assistant";
const element=(n:Node|null)=> n instanceof Element ? n : n?.parentElement;

export function SelectionAssistant() {
  const [source,setSource]=useState<Source|null>(null);
  const [messages,update]=useState<Turn[]>([]);
  const [busy,loading]=useState(false);
  const [mode,label]=useState("");
  const [error,warn]=useState("");
  const panel=useRef<HTMLElement>(null);
  const input=useRef<HTMLInputElement>(null);
  const transcript=useRef<HTMLDivElement>(null);
  const version=useRef(0);
  const dismiss=()=>{++version.current;setSource(null);};

  useEffect(()=>{
    let frame=0;
    const capture=(target:EventTarget|null)=>{
      if(target instanceof Element && target.closest(excluded)) return;
      const selection=window.getSelection();
      if(!selection?.rangeCount || selection.isCollapsed) return;
      const range=selection.getRangeAt(0).cloneRange();
      const el=element(range.startContainer);
      const text=selection.toString().trim();
      if(!el || el.closest(excluded) || element(range.endContainer)?.closest(excluded) ||
        !text || text.length>2000 || !/[\p{Letter}\p{Number}]/u.test(text)) return;
      const block=el.closest("tr,li,p,article") ?? el;
      const anchor=block.querySelector("a[href^='/accounts/']");
      const path=location.pathname.startsWith("/accounts/") ? location.pathname : anchor?.getAttribute("href") ?? location.pathname;
      const accountId=/^\/accounts\/([\da-f-]{36})$/i.exec(path)?.[1];
      version.current++;
      setSource({range,text,context:(block.textContent ?? "").trim().slice(0,1600),
        source:(document.querySelector("main h1")?.textContent ?? location.pathname).slice(0,200),accountId});
      update([]);loading(false);warn("");label("");
    };
    const outside=(e:PointerEvent)=>{
      cancelAnimationFrame(frame);
      if(panel.current && !e.composedPath().includes(panel.current)) {
        dismiss();
        window.getSelection()?.removeAllRanges();
      }
    };
    const pointer=(e:PointerEvent)=>{
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>capture(e.target));
    };
    const shortcut=(e:KeyboardEvent)=>{
      if(e.altKey && e.code==="KeyI" && panel.current){e.preventDefault();input.current?.focus();}
    };
    const keys=(e:KeyboardEvent)=>{
      if(e.key==="Escape" && panel.current) {dismiss();return;}
      if(e.shiftKey && /Arrow|End|Home/.test(e.key)) capture(e.target);
    };
    document.addEventListener("pointerdown",outside,true);
    document.addEventListener("pointerup",pointer);
    document.addEventListener("keydown",shortcut,true);
    document.addEventListener("keyup",keys);
    return ()=>{
      document.removeEventListener("pointerdown",outside,true);
      document.removeEventListener("pointerup",pointer);
      document.removeEventListener("keydown",shortcut,true);
      document.removeEventListener("keyup",keys);
      cancelAnimationFrame(frame);version.current++;
    };
  },[]);
  useLayoutEffect(()=>{
    const box=panel.current;
    if(!box || !source) return;
    const place=()=>{
      const r=source.range.getBoundingClientRect();
      const x=Math.max(10,Math.min(innerWidth-box.offsetWidth-10,r.left));
      const y=r.bottom+box.offsetHeight+20<innerHeight ? r.bottom+10 : r.top-box.offsetHeight-10;
      box.style.left=x+"px";
      box.style.top=Math.max(10,Math.min(innerHeight-box.offsetHeight-10,y))+"px";
    };
    const observer=new ResizeObserver(place);
    observer.observe(box);place();
    window.addEventListener("resize",place);
    document.addEventListener("scroll",place,true);
    return ()=>{observer.disconnect();window.removeEventListener("resize",place);document.removeEventListener("scroll",place,true);};
  },[source]);
  useEffect(()=>{if(transcript.current) transcript.current.scrollTop=transcript.current.scrollHeight;},[messages]);
  if(!source) return null;
  const {text,context,accountId}=source;
  async function ask(question:string) {
    if (!source || !question || busy) return;
    const id=version.current;
    const history=messages.slice(-8);
    loading(true);warn("");
    try {
      const result=await request<{answer:string;mode:string}>("/api/v1/verakion/explain",{method:"POST",
        body:{text,context,accountId,source:source.source,history,question}});
      if(id!==version.current) return;
      update([...messages,{role:"user",content:question},{role:"assistant",content:result.answer.slice(0,3000)}]);
      label(result.mode);
      if(input.current) {input.current.value="";input.current.focus();}
    } catch(e) {if(id===version.current) warn((e as Error).message);}
    finally {if(id===version.current) loading(false);}
  }
  return <aside ref={panel} className="selection-assistant material-float" aria-label="Ask Verakion about selection">
    <div className="op-row"><strong>Ask Verakion</strong><small>{mode || "Alt + I to focus"}</small>
      <button type="button" className="btn ghost sm" onClick={dismiss} aria-label="Close selection assistant">Close</button></div>
    <blockquote title={text}>{text}</blockquote>
    <div ref={transcript} className="selection-history" aria-live="polite">
      {messages.map((m,i)=>m.role==="user" ? <strong key={i}>{m.content}</strong> : <Markdown key={i} text={m.content}/>)}
    </div>
    {error && <p role="alert">{error}</p>}
    <form className="op-row" onSubmit={e=>{e.preventDefault();void ask(input.current?.value.trim() ?? "");}}>
      <input key={version.current} ref={input} maxLength={600} placeholder="Ask about this selection" aria-label="Question about selection" required readOnly={busy}/>
      <button className="btn primary sm" disabled={busy}>{busy ? "Asking…" : "Ask"}</button>
    </form>
  </aside>;
}
