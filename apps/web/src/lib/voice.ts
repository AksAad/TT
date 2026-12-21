import { useCallback, useEffect, useRef, useState } from "react";

type Event = (kind:string, text?:string)=>void;
interface Recognition {
  start():void; abort():void;
  interimResults:boolean; continuous:boolean;
  onstart:()=>void; onend:()=>void; onerror:(e:{error:string})=>void;
  onresult:(e:{resultIndex:number; results:ArrayLike<{isFinal:boolean; 0:{transcript:string}}>})=>void;
}
declare global {
  interface Window {
    desktopVoice?: {
      start(mode:string,text:string):Promise<void>;
      stop():void;
      subscribe(fn:Event):()=>void;
    };
    SpeechRecognition?:new()=>Recognition;
    webkitSpeechRecognition?:new()=>Recognition;
  }
}

function startVoice(mode:"listen"|"speak",text:string,emit:Event) {
  const bridge = window.desktopVoice;
  if (bridge) {
    const unsubscribe = bridge.subscribe(emit);
    bridge.start(mode,text).catch(e=>emit("error",String(e.message).split("Error: ").pop()));
    return ()=>{ unsubscribe(); bridge.stop(); };
  }
  if (mode==="speak") {
    if (!window.speechSynthesis) throw Error("Speech playback is unavailable.");
    const speech = new SpeechSynthesisUtterance(text);
    speech.onstart=()=>emit("ready");
    speech.onend=()=>emit("end");
    speech.onerror=e=>emit("error","Speech playback failed: "+e.error);
    window.speechSynthesis.speak(speech);
    return ()=>window.speechSynthesis.cancel();
  }
  const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  if (!Recognition) throw Error("Dictation is unavailable in this browser. Use Windows desktop or type.");
  const input = new Recognition();
  input.continuous = true;
  input.interimResults = true;
  input.onstart=()=>emit("ready");
  input.onerror=e=>emit("error",e.error==="not-allowed" ? "Microphone access denied." : "Dictation failed: "+e.error);
  input.onend=()=>emit("end");
  input.onresult=e=>{
    let pending="";
    for (let i=e.resultIndex;i<e.results.length;i++) {
      const result=e.results[i];
      if (result.isFinal) emit("final",result[0].transcript);
      else pending+=result[0].transcript;
    }
    emit("partial",pending);
  };
  input.start();
  return ()=>input.abort();
}

export function useVoice(input:string, setInput:(value:string)=>void, active:boolean, thread:string|null, generation:number) {
  const [playing,setPlaying]=useState("");
  const [status,setStatus]=useState("");
  const dispose=useRef<()=>void>();
  const version=useRef(0);
  const stop=useCallback(()=>{
    version.current++;
    dispose.current?.();
    dispose.current=undefined;
    setPlaying("");setStatus("");
  },[]);
  useEffect(()=>{stop();return stop;},[active,thread,generation,stop]);
  const toggle=(id:string,content="")=>{
    stop();
    if (playing===id) return;
    const ticket=version.current;
    const listen=id==="mic";
    let draft=input.trimEnd();
    setPlaying(id);setStatus(listen ? "Starting dictation…" : "Preparing speech…");
    const emit:Event=(kind,text="")=>{
      if (ticket!==version.current) return;
      if (kind==="error") {stop();setStatus(text);return;}
      if (kind==="end") {stop();return;}
      if (kind==="ready") setStatus(listen ? "Listening · Stop to edit before sending" : "Reading aloud");
      if (kind==="partial" || kind==="final") {
        const value = [draft,text.trim()].filter(Boolean).join(" ");
        setInput(value.slice(0,8000));
        if (kind==="final") draft=value;
        if (value.length>=8000) {stop();setStatus("Message limit reached.");}
      }
    };
    try {
      const speech=content.replace(/[*#_`|]/g," ").replace(/\s+/g," ").trim();
      if (speech.length>24000) throw Error("This reply is too long for playback.");
      const cancel=startVoice(listen ? "listen" : "speak",speech,emit);
      const timer=window.setTimeout(()=>emit("end"),listen ? 60000 : 1800000);
      dispose.current=()=>{window.clearTimeout(timer);cancel();};
    } catch(e) {emit("error",(e as Error).message);}
  };
  return {playing,status,stop,toggle};
}
