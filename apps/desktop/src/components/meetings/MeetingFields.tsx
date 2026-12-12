import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { AlignLeft, CalendarDays, Clock, Trash2, Users } from "lucide-react";
import {
  addParticipant,
  createMeeting,
  moveStart,
  participantIds,
  removeParticipant,
  updateMeeting,
  type MeetingInfo,
  type PageMeta,
} from "@revia/core";
import { currentUserId, useSession } from "../../lib/session";
import { moveToTrash } from "../../lib/trash";
import { undoableTree } from "../../lib/undo";
import { workspaceDoc } from "../../lib/workspace";
import { markCreated } from "../../lib/motion";
import { PersonList, PersonView } from "../database/PersonValue";
import { CheckBox } from "../ui/CheckBox";
import { DatePicker } from "../ui/DatePicker";
import { Dialog, PrimaryButton, SecondaryButton } from "../ui/Dialog";
import { Popover } from "../ui/Popover";
import { translate, useTranslation } from "../../lib/i18n";

/** "All day", "14:00" or "14:00 – 15:00". */
export function formatMeetingTime(meeting: Pick<MeetingInfo, "start" | "end">): string {
  if (!meeting.start) return translate("meetings.allDay");
  return meeting.end ? `${meeting.start} – ${meeting.end}` : meeting.start;
}

/** Meetings need people to invite, so participants exist only in a signed-in teamspace. */
function useCanInvite(): boolean {
  return useSession((s) => s.activeRepoId !== null && s.user !== null);
}

const timeInputClass =
  "h-6 rounded-[6px] border border-line bg-panel px-1.5 text-[13px] tabular-nums outline-none focus:border-accent disabled:opacity-40";

/** All-day switch plus start and end time inputs. */
function TimeRange({
  start,
  end,
  onChange,
}: {
  start: string | undefined;
  end: string | undefined;
  onChange: (patch: { start?: string | null; end?: string | null }) => void;
}) {
  const t = useTranslation();
  const allDay = !start;
  return (
    // Fixed height, so switching between all-day and timed does not resize the row.
    <div className="flex h-8 items-center gap-2 px-1.5 text-[13px]">
      <label className="flex items-center gap-1.5 text-muted select-none hover:text-fg">
        <CheckBox
          checked={allDay}
          onClick={() => onChange(allDay ? { start: "09:00", end: "10:00" } : { start: null, end: null })}
        />
        {t("meetings.allDay")}
      </label>
      {!allDay && (
        <>
          <input
            type="time"
            aria-label={t("meetings.startTime")}
            value={start ?? ""}
            onChange={(e) => e.target.value && onChange(moveStart({ start, end }, e.target.value))}
            className={timeInputClass}
          />
          <span className="text-faint">–</span>
          <input
            type="time"
            aria-label={t("meetings.endTime")}
            value={end ?? ""}
            min={start}
            onChange={(e) => onChange({ end: e.target.value || null })}
            className={timeInputClass}
          />
          {end !== undefined && start !== undefined && end <= start && <span className="text-[12px] text-danger">{t("meetings.invalidTimeRange")}</span>}
        </>
      )}
    </div>
  );
}

/** Participant avatars with a member picker that adds and removes people. */
function ParticipantsEditor({ ids, onToggle }: { ids: string[]; onToggle: (id: string) => void }) {
  const t = useTranslation();
  return (
    <Popover
      trigger={(props) => (
        <button type="button" {...props} className="flex min-h-7 w-full min-w-0 items-center rounded-[6px] px-1.5 py-1 text-left hover:bg-hover">
          {ids.length ? <PersonView ids={ids} /> : <span className="text-[13px] text-faint">{t("meetings.addParticipants")}</span>}
        </button>
      )}
    >
      {() => <PersonList ids={ids} onToggle={onToggle} />}
    </Popover>
  );
}

function Field({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-8 items-center gap-2">
      <span className="flex w-32 shrink-0 items-center gap-2 text-[13px] text-muted">
        {icon}
        {label}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Date, time, participants and description of a meeting page, above its notes. */
export function MeetingDetails({ page, meeting }: { page: PageMeta; meeting: MeetingInfo }) {
  const t = useTranslation();
  const navigate = useNavigate();
  const canInvite = useCanInvite();
  const ids = participantIds(meeting);
  const update = (patch: Parameters<typeof updateMeeting>[2], mergeKey?: string) =>
    undoableTree(() => updateMeeting(workspaceDoc, page.id, patch), mergeKey ? { mergeKey: `${mergeKey}:${page.id}` } : undefined);

  const toggle = (id: string) =>
    undoableTree(() =>
      ids.includes(id)
        ? removeParticipant(workspaceDoc, page.id, id)
        : addParticipant(workspaceDoc, page.id, id, { by: currentUserId(), at: Date.now() }),
    );

  return (
    <div className="mt-5 flex flex-col gap-0.5 border-b border-line pb-4">
      <Field icon={<CalendarDays className="size-4" />} label={t("common.date")}>
        <DatePicker value={meeting.date} onChange={(date) => date && update({ date })} />
      </Field>
      <Field icon={<Clock className="size-4" />} label={t("common.time")}>
        <TimeRange start={meeting.start} end={meeting.end} onChange={(patch) => update(patch, "meeting-time")} />
      </Field>
      {(canInvite || ids.length > 1) && (
        <Field icon={<Users className="size-4" />} label={t("meetings.participants")}>
          {canInvite ? <ParticipantsEditor ids={ids} onToggle={toggle} /> : <PersonView ids={ids} />}
        </Field>
      )}
      <Field icon={<AlignLeft className="size-4" />} label={t("common.description")}>
        <input
          data-app-undo
          value={meeting.description ?? ""}
          onChange={(e) => update({ description: e.target.value }, "meeting-description")}
          placeholder={t("common.empty")}
          aria-label={t("common.description")}
          className="w-full rounded-[6px] bg-transparent px-1.5 py-1 text-[13px] outline-none placeholder:text-faint hover:bg-hover focus:bg-hover"
        />
      </Field>
      <div className="mt-1">
        <button
          type="button"
          onClick={() => {
            moveToTrash(page.id);
            void navigate({ to: "/meetings" });
          }}
          className="flex items-center gap-1.5 rounded-control px-1.5 py-1 text-[12.5px] text-faint hover:bg-hover hover:text-danger"
        >
          <Trash2 className="size-3.5" /> {t("trash.move")}
        </button>
      </div>
    </div>
  );
}

/** Creates a meeting on `date` once the form is saved; cancelling writes nothing. */
export function NewMeetingDialog({ date, onClose }: { date: string | null; onClose: () => void }) {
  const t = useTranslation();
  return (
    <Dialog open={date !== null} onClose={onClose} title={t("meetings.new")} width={480}>
      {date !== null && <NewMeetingForm key={date} initialDate={date} onClose={onClose} />}
    </Dialog>
  );
}

function NewMeetingForm({ initialDate, onClose }: { initialDate: string; onClose: () => void }) {
  const t = useTranslation();
  const canInvite = useCanInvite();
  const me = currentUserId();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(initialDate);
  const [time, setTime] = useState<{ start?: string; end?: string }>({ start: "09:00", end: "10:00" });
  const [people, setPeople] = useState<string[]>(canInvite ? [me] : []);
  const [description, setDescription] = useState("");
  const invalid = !!time.start && !!time.end && time.end <= time.start;

  const save = () => {
    if (invalid) return;
    markCreated(
      undoableTree(() =>
        createMeeting(workspaceDoc, {
          title: title.trim(),
          date,
          start: time.start,
          end: time.end,
          description,
          participants: people,
          createdBy: me,
          at: Date.now(),
        }),
      ),
    );
    onClose();
  };

  const patchTime = (patch: { start?: string | null; end?: string | null }) =>
    setTime((t) => {
      const next = { ...t };
      if (patch.start !== undefined) next.start = patch.start ?? undefined;
      if (patch.end !== undefined) next.end = patch.end ?? undefined;
      return next;
    });

  return (
    <div className="flex flex-col gap-1">
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          }
        }}
        placeholder={t("meetings.subject")}
        aria-label={t("meetings.subject")}
        className="mb-2 w-full rounded-[10px] border border-line bg-panel px-3 py-2 text-[14px] outline-none placeholder:text-faint focus:border-accent"
      />
      <Field icon={<CalendarDays className="size-4" />} label={t("common.date")}>
        <DatePicker value={date} onChange={(value) => value && setDate(value)} />
      </Field>
      <Field icon={<Clock className="size-4" />} label={t("common.time")}>
        <TimeRange start={time.start} end={time.end} onChange={patchTime} />
      </Field>
      {canInvite && (
        <Field icon={<Users className="size-4" />} label={t("meetings.participants")}>
          <ParticipantsEditor
            ids={people}
            // The creator always takes part.
            onToggle={(id) => id !== me && setPeople((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]))}
          />
        </Field>
      )}
      <Field icon={<AlignLeft className="size-4" />} label={t("common.description")}>
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t("common.empty")}
          aria-label={t("common.description")}
          className="w-full rounded-[6px] bg-transparent px-1.5 py-1 text-[13px] outline-none placeholder:text-faint hover:bg-hover focus:bg-hover"
        />
      </Field>
      <p className="mt-1 text-[12px] text-faint">{t("meetings.notesHint")}</p>
      <div className="mt-4 flex justify-end gap-2">
        <SecondaryButton onClick={onClose}>{t("common.cancel")}</SecondaryButton>
        <PrimaryButton onClick={save} disabled={invalid}>
          {t("meetings.create")}
        </PrimaryButton>
      </div>
    </div>
  );
}
