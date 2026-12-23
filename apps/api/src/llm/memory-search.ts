import type { AgentMemory } from "../repositories/verakion";

type Note=Pick<AgentMemory,"kind"|"key"|"value">;
type Vector=Map<string,number>;

export const recallPattern=/^(?:what do you remember|show (?:my )?memory)(?: about (.{1,160}?))?[?.]?$/i;

// Sparse TF-IDF embeddings share a vocabulary for one user's active notes.
// Rebuild per query so edits, expiry and deletion never leave a second index.
function counts(text:string):Vector {
  const v:Vector=new Map();
  for(const token of text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    v.set(token, (v.get(token) ?? 0)+1);
  return v;
}

export function rankMemory(notes:Note[],query:string,includePreferences=false):Note[] {
  const rows=notes.filter(n=>n.kind!=="approval");
  if(!query.trim()) return rows;
  const frequency:Vector=new Map();
  const docs=rows.map(n=>{
    const v=counts(n.key+" "+(JSON.stringify(n.value) ?? "").slice(0,4000));
    for(const k of v.keys()) frequency.set(k,(frequency.get(k) ?? 0)+1);
    return v;
  });
  function embed(vector:Vector) {
    let norm=0;
    for(const [token,n] of vector) {
      const weight=(1+Math.log(n))*(1+Math.log((1+rows.length)/(1+(frequency.get(token) ?? 0))));
      norm+=weight*weight;
      vector.set(token,weight);
    }
    for(const [k,w] of vector) vector.set(k,w/Math.sqrt(norm));
    return vector;
  }
  const q=embed(counts(query));
  return rows.map((note,i)=>{
    let score=0;
    for(const [k,w] of embed(docs[i])) score+=w*(q.get(k) ?? 0);
    return {note,score};
  }).filter(r=>r.score>0 || (includePreferences && r.note.kind==="preference"))
    .sort((a,b)=>b.score-a.score).map(r=>r.note);
}
