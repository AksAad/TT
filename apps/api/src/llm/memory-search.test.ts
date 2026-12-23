import { expect,it } from "vitest";
import { rankMemory,recallPattern } from "./memory-search";

const notes=[
  {kind:"approval",key:"renewal",value:"Acme"},
  {kind:"preference",key:"format",value:"short"},
  {kind:"fact",key:"renewal",value:"Orion"},
  {kind:"workflow",key:"Acme",value:"renewal"},
] as const;
it("ranks account and topic matches ahead of partial matches",()=>{
  const topic=recallPattern.exec("What do you remember about Acme renewal?")?.[1];
  expect(topic).toBe("Acme renewal");
  expect(rankMemory([...notes],topic!)).toEqual([notes[3],notes[2]]);
});
it("keeps unrelated notes and authorization out of recall",()=>{
  expect(rankMemory([...notes],"unrelated")).toEqual([]);
  expect(rankMemory([...notes],"unrelated",true)).toEqual([notes[1]]);
  expect(rankMemory([...notes],"")).toEqual(notes.slice(1));
});
