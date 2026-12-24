import {useRef,useState} from "react";
import {request} from "../api/client";
import type {CsvUploadResult} from "../api/types";
import {Link} from "react-router-dom";

type Review = {
  headers:string[]; fields:string[]; mapping:string[]; sample:string[];
  rows:number; total:number; errors:string[]; errorCount:number;
};

export function CustomerImport() {
  const [review,show]=useState<Review|null>(null);
  const [mapping,map]=useState<string[]>([]);
  const [result,finish]=useState<CsvUploadResult|null>(null);
  const [busy,work]=useState(false);
  const [error,report]=useState("");
  const content=useRef("");
  const file=useRef<HTMLInputElement>(null);
  const changed=review?.mapping.some((field,i)=>field!==mapping[i]);
  const endpoint="/api/v1/integrations/csv/upload";
  async function read(source?:File) {
    work(true); report(""); finish(null);
    try {
      if(source) {
        show(null); map([]); content.current="";
        if(source.size>5_000_000) throw new Error("Choose a CSV file smaller than 5 MB.");
        content.current=await source.text();
      }
      const data=await request<Review>(endpoint,{method:"POST",body:{
        content:content.current,mapping:source ? undefined : mapping,preview:true
      }});
      show(data); map(data.mapping);
    } catch(e) { report((e as Error).message); }
    finally { work(false); }
  }
  async function upload() {
    work(true); report("");
    try {
      const data=await request<CsvUploadResult>(endpoint,{method:"POST",body:{content:content.current,mapping}});
      finish(data); show(null); map([]); content.current="";
      if (file.current) file.current.value="";
    } catch(e) { report((e as Error).message); }
    finally { work(false); }
  }
  return <section className="panel" style={{overflowWrap:"anywhere"}}>
    <h2 className="section-label">Customer import</h2>
    <p>Choose a UTF-8 CSV with headers, up to 5 MB and 5,000 rows. Review the mapping before saving.</p>
    <p className="muted">Account name is required. Matching names update existing accounts. Blank fields leave existing values unchanged.
      Use YYYY-MM-DD dates, numeric monthly revenue and ISO timestamps with a time zone. Map Zendesk and Mixpanel IDs for signal sync.</p>
    <div className="field">
      <label htmlFor="csv-file">CSV file</label>
      <input ref={file} type="file" id="csv-file" accept=".csv,text/csv" disabled={busy}
        onChange={e=>{const source=e.target.files?.[0]; if(source) void read(source);}}/>
    </div>
    {error && <p role="alert" className="banner warn">{error}</p>}
    {busy && <p role="status">Processing the file…</p>}
    {review && <>
      <h3>Field mapping</h3>
      <div className="table-wrap"><table className="data" aria-label="Customer field mapping">
        <thead><tr><th>CSV column</th><th>First row</th><th>Verakis field</th></tr></thead>
        <tbody>{review.headers.map((header,i)=><tr key={i}>
          <td style={{whiteSpace:"normal",maxWidth:200}}>{header || "Column "+(i+1)}</td>
          <td style={{whiteSpace:"normal",maxWidth:220}}>{review.sample[i]?.slice(0,100) || "—"}</td>
          <td><select aria-label={"Map column "+(i+1)+" "+header} className="input" value={mapping[i] ?? ""} disabled={busy}
            onChange={e=>map(mapping.map((f,j)=>i===j?e.target.value:f))}>
            <option value="">Skip column</option>
            {review.fields.map(f=><option key={f} value={f}>{f.replaceAll("_"," ")}</option>)}
          </select></td>
        </tr>)}</tbody>
      </table></div>
      <p role="status">{changed ? "Validate the updated mapping before importing." :
        review.rows+" of "+review.total+" rows valid · "+review.errorCount+" issues · "+mapping.filter(f=>!f).length+" skipped columns"}</p>
      {!changed && review.errorCount>0 && <div className="banner warn"><div>Correct the mapping or select a corrected file. No records saved.
        <ul>{review.errors.map((e,i)=><li key={i}>{e}</li>)}</ul>
        {review.errorCount>review.errors.length && "Showing the first 30 issues."}
      </div></div>}
      <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
        <button className="btn" disabled={busy} onClick={()=>read()}>Validate mapping</button>
        <button className="btn primary" disabled={busy || changed || review.errorCount>0 || !review.rows} onClick={upload}>Import customers</button>
      </div>
    </>}
    {result && <div role="status">
      <p>{result.accounts} account rows saved · {result.signals} signals saved · <Link to="/accounts">View accounts</Link></p>
      {result.errors.length>0 && <div className="banner warn"><div>Some updates failed. Check saved records before retrying.
        <ul>{result.errors.slice(0,30).map((e,i)=><li key={i}>{e}</li>)}</ul>
      </div></div>}
    </div>}
  </section>;
}
