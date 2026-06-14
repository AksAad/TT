import { useState, type FormEvent } from "react";
import { api } from "../api/client";
import { ErrorPanel } from "./ErrorPanel";
import { useMutation } from "../hooks/useQuery";

interface Props {
  accountId: string;
  accountName: string;
  outreachId?: string | null;
  googleConnected: boolean;
  onClose: () => void;
  onCreated: () => void;
}

export function ScheduleCallModal({
  accountId,
  accountName,
  outreachId,
  googleConnected,
  onClose,
  onCreated,
}: Props) {
  const defaultStart = new Date(Date.now() + 24 * 60 * 60 * 1000);
  defaultStart.setMinutes(0, 0, 0);
  const pad = (n: number) => n.toString().padStart(2, "0");
  const isoLocal = (d: Date) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

  const [subject, setSubject] = useState(`Customer Success Review — ${accountName}`);
  const [start, setStart] = useState(isoLocal(defaultStart));
  const [duration, setDuration] = useState(30);
  const [attendees, setAttendees] = useState("");
  const [agenda, setAgenda] = useState(
    `Customer success review for ${accountName}.\n\n• Validate ongoing satisfaction\n• Review value realization against expected outcomes\n• Identify improvement opportunities\n• Align on next steps`,
  );
  const schedule = useMutation(() => {
    const startDate = new Date(start);
    const endDate = new Date(startDate.getTime() + duration * 60 * 1000);
    return api.scheduleCall(accountId, {
      subject,
      startTime: startDate.toISOString(),
      endTime: endDate.toISOString(),
      attendees: attendees.split(",").map((a) => a.trim()).filter(Boolean),
      agenda,
      provider: googleConnected ? "google" : "teams_deeplink",
      outreachId: outreachId ?? undefined,
    });
  });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const result = await schedule.run();
    if (!result) return;
    if (result.provider === "teams_deeplink" && result.deepLink) {
      window.open(result.deepLink, "_blank", "noopener");
    } else if (result.provider === "google" && result.eventLink) {
      window.open(result.eventLink, "_blank", "noopener");
    }
    onCreated();
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Schedule a customer success call</h3>
        {schedule.error != null && <ErrorPanel error={schedule.error} />}
        <form onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="sc-subject">Subject</label>
            <input id="sc-subject" className="input" value={subject} onChange={(e) => setSubject(e.target.value)} required />
          </div>
          <div className="form-row">
            <div className="field">
              <label htmlFor="sc-start">Start (local)</label>
              <input id="sc-start" className="input" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="sc-duration">Duration (min)</label>
              <input
                id="sc-duration"
                className="input"
                type="number"
                min={15}
                max={240}
                step={15}
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value))}
                required
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="sc-attendees">Attendees (comma-separated emails)</label>
            <input id="sc-attendees" className="input" value={attendees} onChange={(e) => setAttendees(e.target.value)} placeholder="champion@example.com, owner@yourco.com" />
          </div>
          <div className="field">
            <label htmlFor="sc-agenda">Agenda</label>
            <textarea id="sc-agenda" className="textarea" value={agenda} onChange={(e) => setAgenda(e.target.value)} />
          </div>
          <p className="disclaimer">
            {googleConnected
              ? "Will create a Google Calendar event and email invites to attendees."
              : "Will open Microsoft Teams new-meeting with details pre-populated. Send the invite from Teams."}
          </p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className="btn sm" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={schedule.pending}>
              {schedule.pending ? "Scheduling…" : "Schedule call"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
