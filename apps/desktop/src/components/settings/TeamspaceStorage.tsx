import { useEffect, useState } from "react";
import { Pencil, RefreshCw } from "lucide-react";
import { useLocale, useTranslation } from "../../lib/i18n";
import { type Teamspace, useSession } from "../../lib/session";
import { assetRequest, assetTarget, cachePrefix, useUploads } from "../../lib/team-images";
import { PrimaryButton, SecondaryButton } from "../ui/Dialog";

type Usage = {
  images: { bytes: number; count: number };
  documents: { pages: number; databases: number; workspace: number };
  used: number;
  limit: number;
  maxMB: number;
  editable: boolean;
};

async function readUsage(space: Teamspace, newLimit?: number): Promise<Usage> {
  const target = assetTarget(space);
  if (!target) throw new Error("Signed out");
  const response = await assetRequest(target, "usage", newLimit === undefined ? {} : {
    method: "PUT", headers: { "X-Image-Limit-MB": String(newLimit) },
  });
  if (!response.ok) throw new Error("Storage request failed");
  const data = await response.json() as Usage;
  const values = [data.images?.bytes, data.images?.count, data.documents?.pages, data.documents?.databases,
    data.documents?.workspace, data.used, data.limit, data.maxMB];
  if (!values.every((n) => Number.isSafeInteger(n) && n >= 0) || typeof data.editable !== "boolean") {
    throw new Error("Invalid storage response");
  }
  return data;
}

function size(bytes: number, locale: string) {
  const index = bytes >= 1e9 ? 3 : bytes >= 1e6 ? 2 : bytes >= 1000 ? 1 : 0;
  return (bytes / 1000 ** index).toLocaleString(locale, { maximumFractionDigits: 2 }) + " " + ["B", "KB", "MB", "GB"][index];
}

export function TeamspaceStorage({ space }: { space: Teamspace }) {
  const t = useTranslation();
  const locale = useLocale();
  const relay = useSession((s) => s.relay?.url);
  const uploads = useUploads();
  const target = assetTarget(space);
  const [data, setData] = useState<Usage>();
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [input, setInput] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailed(false);
    readUsage(space).then((usage) => {
      if (active) setData(usage);
    }).catch(() => {
      if (active) setFailed(true);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [space, relay, refresh]);

  const valid = data && input !== null && /^\d{1,4}$/.test(input) && Number(input) <= data.maxMB;
  const save = async () => {
    if (!valid || saving) return;
    setSaving(true);
    setSaveFailed(false);
    try {
      setData(await readUsage(space, Number(input)));
      setInput(null);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const format = (value: number) => size(value, locale);
  const fraction = data && data.limit > 0 ? Math.min(1, data.used / data.limit) : 0;
  const total = data && data.images.bytes + data.documents.pages + data.documents.databases + data.documents.workspace;
  const rows = data && [
    [t("storage.images", { count: data.images.count }), data.images.bytes],
    [t("storage.pages"), data.documents.pages],
    [t("storage.databases"), data.documents.databases],
    [t("storage.workspace"), data.documents.workspace],
  ] as const;
  return (
    <section className="mt-5 border-t border-line pt-4 text-[13.5px]" aria-label={t("storage.title")}>
      <div className="flex items-center gap-2">
        <h3 className="text-[14.5px] font-medium">{t("storage.title")}</h3>
        <button type="button" aria-label={t("storage.refresh")} data-tooltip={t("storage.refresh")}
          disabled={loading || input !== null} onClick={() => setRefresh(refresh + 1)}
          className="rounded-control p-1.5 text-muted hover:bg-hover hover:text-fg disabled:opacity-50">
          <RefreshCw className={loading ? "size-3.5 animate-spin" : "size-3.5"} />
        </button>
        {total !== undefined && <span className="ml-auto font-medium tabular-nums">{format(total)}</span>}
      </div>
      {loading && !data && <p role="status" className="text-muted">{t("common.loading")}</p>}
      {failed && <p role="alert" className="text-muted">{t("storage.unavailable")}</p>}
      {data && (
        <>
          <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {rows?.map(([label, bytes]) => (
              <div key={label} className="flex items-center justify-between gap-2">
                <dt className="text-muted">{label}</dt>
                <dd className="tabular-nums">{format(bytes)}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-4 rounded-card border border-line bg-surface px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{t("storage.limit")}</span>
              {data.editable && input === null && (
                <button type="button" aria-label={t("storage.edit")} data-tooltip={t("storage.edit")} disabled={loading}
                  onClick={() => { setInput(String(data.limit / 1e6)); setSaveFailed(false); }}
                  className="rounded-control p-1 text-muted hover:bg-hover hover:text-fg"><Pencil className="size-3.5" /></button>
              )}
              <span className="ml-auto tabular-nums">{format(data.used)} / {format(data.limit)}</span>
            </div>
            <div role="meter" aria-label={t("storage.limit")} aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={Math.round(fraction * 100)} aria-valuetext={data.limit ? format(data.used) + " / " + format(data.limit) : t("storage.paused")}
              className="my-2 h-1.5 overflow-hidden rounded-full bg-line">
              <div className={`h-full rounded-full ${fraction >= 0.8 ? "bg-amber-500" : "bg-accent"}`} style={{ width: fraction * 100 + "%" }} />
            </div>
            <p className="text-muted">{t("storage.shared")}</p>
            {data.limit === 0 || data.used >= data.limit ? (
              <p role="status" className="mt-1 font-medium">{t("storage.paused")}</p>
            ) : fraction >= 0.8 && <p role="status" className="mt-1">{t("storage.low", { size: format(data.limit - data.used) })}</p>}
            {input !== null && (
              <form className="mt-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2">
                    <input type="number" min={0} max={data.maxMB} step={1} required value={input} disabled={saving}
                      aria-label={t("storage.edit")} onChange={(event) => setInput(event.target.value)}
                      className="w-24 rounded-control border border-line-strong bg-panel-2 px-2 py-1.5 tabular-nums" />
                    MB
                  </label>
                  <PrimaryButton disabled={!valid || saving} onClick={() => void save()}>{t("storage.save")}</PrimaryButton>
                  <SecondaryButton disabled={saving} onClick={() => setInput(null)}>{t("common.cancel")}</SecondaryButton>
                </div>
                <p className="mt-2 text-muted">{t("storage.range", { max: data.maxMB })}</p>
                {saveFailed && <p role="alert">{t("storage.saveFailed")}</p>}
              </form>
            )}
          </div>
          {target && uploads.prefix === cachePrefix(target) && uploads.pending > 0 && (
            <p className="mt-2">{t("storage.pending", { count: uploads.pending })}</p>
          )}
          <p className="mt-2 text-[12.5px] text-muted">{t("storage.note")}</p>
        </>
      )}
    </section>
  );
}
