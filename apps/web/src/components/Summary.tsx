import { formatNumber } from "../lib/format";

export function Summary({text}: {text: string}) {
  return <span className="summary-copy">{text.split(/(\$[\d,.]+[KMB]?|\b\d+\.\d{3,}(?: sessions?)?%?|\b\d+(?:\.\d+)?%|\b(?:critical|high risk|at risk|recommendation|next step|renewal)\b)/gi)
    .map((part,i) => i % 2 ? <strong key={i}>{part.replace(/^\d+\.\d{3,}/, n => part.includes("session") ? String(Math.round(+n)) : formatNumber(+n))}</strong> : part)}</span>;
}
