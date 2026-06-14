import { formatDelta } from "../lib/format";

/** 7-day score delta with CSS triangle direction indicator.
    A rising risk score is bad (red), a falling one is good (green). */
export function Delta({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) {
    return <span className="delta-flat">—</span>;
  }
  const rounded = Math.round(value);
  if (rounded > 0) {
    return (
      <span className="delta-up" aria-label={`Up ${rounded} over 7 days`}>
        <span className="tri-up" aria-hidden="true" />
        {formatDelta(rounded)}
      </span>
    );
  }
  if (rounded < 0) {
    return (
      <span className="delta-down" aria-label={`Down ${Math.abs(rounded)} over 7 days`}>
        <span className="tri-down" aria-hidden="true" />
        {formatDelta(rounded)}
      </span>
    );
  }
  return <span className="delta-flat">0</span>;
}
