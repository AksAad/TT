import {z} from "zod";
import {Errors} from "@verakis/core";
import {googleRequest,getBusyIntervals} from "./google";

const google="https://www.googleapis.com";
const gmail="https://gmail.googleapis.com/gmail/v1/users/me";
const calendar=google+"/calendar/v3";
const eventUrl=calendar+"/calendars/primary/events";
export const mailScope=google+"/auth/gmail.readonly";
export const calendarScope=google+"/auth/calendar.calendarlist.readonly";
const messageId=/^<[^<>\s\r\n]+@[^<>\s\r\n]+>$/;
const providerId=z.string().regex(/^[\w-]+$/).max(256);

async function call(url:string,token:string,method="GET",body?:unknown) {
  const response=await googleRequest(url,{
    method,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
    body:body ? JSON.stringify(body) : undefined,
  },method==="GET");
  if (!response.ok) throw Errors.validation("Google request failed ("+response.status+"). Check access and history before retrying.");
  return response.status===204 ? null : response.json();
}

const threadSchema=z.object({id:providerId,messages:z.array(z.object({
  id:providerId.optional(),internalDate:z.coerce.number().int().min(1).max(8640000000000000),
  labelIds:z.array(z.string()).optional(), snippet:z.string().default(""),
  payload:z.object({headers:z.array(z.object({name:z.string(),value:z.string()}))})
}))});

// Only import conversation metadata for a single explicitly selected participant.
function address(raw:string) {
  if (/[\r\n;]/.test(raw)) return "";
  const match=/^(?:[^<>@]*)<([^<>\s]+)>$/.exec(raw.trim());
  const parsed=z.string().email().safeParse(match?.[1] ?? raw.trim());
  return parsed.success ? parsed.data.toLowerCase() : "";
}

export function parseThread(input:unknown,mailbox:string,recipient:string) {
  const t=threadSchema.parse(input);
  const messages=t.messages.filter(m=>!m.labelIds?.some(l=>["DRAFT","SPAM","TRASH"].includes(l)));
  const parsed=messages.map(m=>{
    const get=(name:string)=>m.payload.headers.filter(h=>h.name.toLowerCase()===name).map(h=>h.value).join(", ");
    const from=address(get("from")),to=address(get("to"));
    const outbound=from===mailbox && to===recipient;
    if((!outbound && !(from===recipient && to===mailbox)) || get("cc") || get("bcc")) return null;
    const subject=get("subject"),id=get("message-id");
    if(!subject.trim() || subject.length>400 || /[\r\n]/.test(subject) || !messageId.test(id)) return null;
    return {id,subject,gmailId:m.id,replyTo:get("in-reply-to"),automatic:!!get("auto-submitted") && get("auto-submitted")!=="no",
      date:new Date(m.internalDate),direction:outbound?"outbound":"inbound",snippet:m.snippet.slice(0,500)};
  });
  const latest=parsed.sort((a,b)=>(b?.date.getTime() ?? 0)-(a?.date.getTime() ?? 0))[0];
  if(!latest || parsed.some(m=>!m) || mailbox===recipient) return null;
  const previous=parsed[1];
  const parent=previous?.direction==="outbound" && latest.replyTo===previous.id ? previous.gmailId : undefined;
  return {...latest,parent,providerId:t.id,count:parsed.length};
}

// Only examine a direct reply to an authorized offer. Never persist full mail.
export async function confirmationCode(token:string,id:string,thread:string) {
  const raw=await call(gmail+"/messages/"+providerId.parse(id)+"?format=full&fields=id,threadId,payload(mimeType,body/data,parts(mimeType,body/data))",token);
  if(raw?.id!==id || raw.threadId!==thread) return;
  const payload=raw.payload;
  const part=payload?.mimeType==="multipart/alternative"?
    payload.parts?.find((p:{mimeType:string})=>p.mimeType==="text/plain"):payload;
  if(part?.mimeType!=="text/plain" || typeof part.body?.data!=="string" || part.body.data.length>32768) return;
  const text=Buffer.from(part.body.data,"base64url").toString("utf8").trim();
  return /^CONFIRM ([0-9A-F]{16})$/i.exec(text)?.[1]?.toUpperCase();
}

export async function fetchThread(token:string,id:string,mailbox:string,recipient:string) {
  const response=await call(gmail+"/threads/"+providerId.parse(id)+"?format=metadata",token);
  const result=parseThread(response,mailbox,recipient);
  if(result && result.providerId!==id) throw Errors.validation("Thread identity changed.");
  return result;
}

export async function searchThreads(token:string,mailbox:string,recipient:string) {
  const url=new URL(gmail+"/threads");
  url.searchParams.set("q","{from:"+recipient+" to:"+recipient+"}");
  url.searchParams.set("maxResults","15");
  const result=z.object({threads:z.array(z.object({id:providerId})).default([])}).parse(await call(url.href,token));
  const found=[];
  for(const id of new Set(result.threads.map(t=>t.id))) {
    const t=await fetchThread(token,id,mailbox,recipient);
    if(t) found.push(t);
  }
  return found;
}

export async function sendReply(token:string,input:{
  mailbox:string;recipient:string;provider_thread:string;message_id:string;subject:string;body:string;
},signature:string) {
  if(!messageId.test(input.message_id) || !input.subject.trim() || /[\r\n]/.test(input.subject) ||
    !input.body.trim() || address(input.mailbox)!==input.mailbox || address(input.recipient)!==input.recipient ||
    !input.mailbox || !input.recipient || input.mailbox===input.recipient)
    throw Errors.validation("Invalid thread or message.");
  const subject=Buffer.from(input.subject,"utf8").toString("base64");
  const text=Buffer.from(input.body+"\n\n"+signature,"utf8").toString("base64").match(/.{1,76}/g)?.join("\r\n");
  const raw=Buffer.from(["From: "+input.mailbox,"To: "+input.recipient,"Subject: =?UTF-8?B?"+subject+"?=",
    "References: "+input.message_id,"In-Reply-To: "+input.message_id,"MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',"Content-Transfer-Encoding: base64","",text].join("\r\n")).toString("base64url");
  const sent=z.object({id:providerId,threadId:providerId}).parse(await call(gmail+"/messages/send",token,"POST",{
    raw,threadId:providerId.parse(input.provider_thread)
  }));
  if(sent.threadId!==input.provider_thread) throw Errors.validation("Unexpected thread in delivery response.");
  return sent.id;
}

export async function calendars(token:string) {
  return z.object({items:z.array(z.object({id:z.string(),summary:z.string(),primary:z.boolean().optional()})).default([])})
    .parse(await call(calendar+"/users/me/calendarList?maxResults=50",token)).items;
}

export async function events(token:string,id:string) {
  const url=new URL(calendar+"/calendars/"+encodeURIComponent(id)+"/events");
  url.searchParams.set("timeMin",new Date().toISOString());
  url.searchParams.set("maxResults","20");
  url.searchParams.set("singleEvents","true");
  url.searchParams.set("orderBy","startTime");
  const when=z.object({date:z.string().optional(),dateTime:z.string().optional()});
  return z.object({items:z.array(z.object({id:z.string(),summary:z.string().optional(),start:when,end:when})).default([])})
    .parse(await call(url.href,token)).items;
}

export async function changeMeeting(token:string,eventId:string,attendees:string[],move?:{startTime:string;endTime:string}) {
  const url=eventUrl+"/"+providerId.parse(eventId)+"?sendUpdates=all";
  if(!move) return call(url,token,"DELETE");
  if((await getBusyIntervals(token,move.startTime,move.endTime,attendees)).length)
    throw Errors.validation("Conflicting meeting. Choose a different slot.");
  const result=await call(url,token,"PATCH",{start:{dateTime:move.startTime},end:{dateTime:move.endTime}});
  if(result?.id!==eventId || Date.parse(result.start?.dateTime)!==Date.parse(move.startTime) ||
     Date.parse(result.end?.dateTime)!==Date.parse(move.endTime))
    throw Errors.validation("Check Calendar to reconcile the change.");
}

export async function suggestSlots(token:string,from:string,attendees:string[]) {
  const start=Date.parse(from);
  const busy=await getBusyIntervals(token,from,new Date(start+8*3600000).toISOString(),attendees);
  const result=[];
  for(let i=0;i<16 && result.length<3;i++) {
    const at=start+i*1800000;
    if(busy.some(b=>Date.parse(b.start)<at+1800000 && Date.parse(b.end)>at)) continue;
    result.push({startTime:new Date(at).toISOString(),endTime:new Date(at+1800000).toISOString()});
  }
  return result;
}
