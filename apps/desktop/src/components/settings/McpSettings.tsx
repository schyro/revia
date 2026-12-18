import { useEffect, useState } from "react";
import { mcpStatus, newMcpToken, updateMcp, type McpPatch, type McpStatus } from "../../lib/mcp/settings";
import { useTranslation } from "../../lib/i18n";
import { showError } from "../../lib/toast";
import { CheckBox } from "../ui/CheckBox";
import { SecondaryButton } from "../ui/Dialog";
import { Segmented, SettingRow, SettingsHeading } from "./controls";

function errorText(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
}

/** A read-only code block with a Copy button. */
function CodeBlock({ text }: { text: string }) {
  const t = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch((e: unknown) => {
        console.error("Could not copy to the clipboard", e);
        showError(t("toast.copyFailed"));
      });
  };
  return (
    <div className="relative mt-3">
      <div className="absolute top-2 right-2">
        <SecondaryButton onClick={copy}>{copied ? t("settings.mcp.copied") : t("settings.mcp.copy")}</SecondaryButton>
      </div>
      <pre className="overflow-x-auto rounded-control border border-line bg-panel-2 p-3 text-[12.5px] leading-relaxed select-text">{text}</pre>
    </div>
  );
}

/** Controls for the built-in MCP server that lets AI agents use the open teamspace. Tauri only. */
export function McpSettings() {
  const t = useTranslation();
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [portInput, setPortInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [transport, setTransport] = useState<"http" | "stdio">("http");

  useEffect(() => {
    let active = true;
    mcpStatus()
      .then((s) => {
        if (!active) return;
        setStatus(s);
        setPortInput(String(s.port));
      })
      .catch((e: unknown) => {
        console.error("Could not read the MCP status", e);
        if (active) setError(errorText(e));
      });
    return () => {
      active = false;
    };
  }, []);

  const apply = (patch: McpPatch) => {
    setError(null);
    updateMcp(patch)
      .then((s) => {
        setStatus(s);
        setPortInput(String(s.port));
      })
      .catch((e: unknown) => {
        console.error("Could not update the MCP settings", e);
        setError(errorText(e));
        // Show the saved port again instead of the rejected one.
        if (status) setPortInput(String(status.port));
      });
  };

  const commitPort = () => {
    if (!status) return;
    const port = Number(portInput);
    if (portInput.trim() === "" || port === status.port) {
      setPortInput(String(status.port));
      return;
    }
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      setError(t("settings.mcp.portInvalid"));
      return;
    }
    apply({ port });
  };

  const httpConfig = status
    ? JSON.stringify(
        {
          mcpServers: {
            revia: {
              type: "http",
              url: `http://127.0.0.1:${status.port}/mcp`,
              headers: { Authorization: `Bearer ${status.token}` },
            },
          },
        },
        null,
        2,
      )
    : "";
  const commandConfig =
    status?.executable != null
      ? JSON.stringify({ mcpServers: { revia: { command: status.executable, args: ["--mcp"] } } }, null, 2)
      : null;

  return (
    <div>
      <SettingsHeading>{t("settings.mcp.title")}</SettingsHeading>
      <p className="mt-1 text-[13.5px] text-muted">{t("settings.mcp.intro")}</p>
      <p className="mt-1 text-[13.5px] text-muted">{t("settings.deviceOnly")}</p>
      {status && (
        <>
          <div className="mt-4 divide-y divide-line border-t border-line">
            <SettingRow label={t("settings.mcp.enable")} description={t("settings.mcp.enableDescription")}>
              <CheckBox
                checked={status.enabled}
                label={t("settings.mcp.enable")}
                onClick={() =>
                  apply(
                    !status.enabled && status.token === ""
                      ? { enabled: true, token: newMcpToken() }
                      : { enabled: !status.enabled },
                  )
                }
              />
            </SettingRow>
            <SettingRow label={t("settings.mcp.allowWrites")} description={t("settings.mcp.allowWritesDescription")}>
              <CheckBox
                checked={status.allowWrites}
                label={t("settings.mcp.allowWrites")}
                onClick={() => apply({ allowWrites: !status.allowWrites })}
              />
            </SettingRow>
            <SettingRow label={t("settings.mcp.allowRemoval")} description={t("settings.mcp.allowRemovalDescription")}>
              <CheckBox
                checked={status.allowWrites && status.allowRemoval}
                label={t("settings.mcp.allowRemoval")}
                onClick={status.allowWrites ? () => apply({ allowRemoval: !status.allowRemoval }) : undefined}
              />
            </SettingRow>
            <SettingRow label={t("settings.mcp.port")} description={t("settings.mcp.portDescription")}>
              <input
                type="number"
                min={1024}
                max={65535}
                step={1}
                value={portInput}
                aria-label={t("settings.mcp.port")}
                onChange={(event) => setPortInput(event.target.value)}
                onBlur={commitPort}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                className="w-24 rounded-control border border-line-strong bg-panel-2 px-2 py-1.5 tabular-nums"
              />
            </SettingRow>
          </div>
          {status.enabled && status.running && (
            <p className="mt-3 text-[13.5px] text-muted">{t("settings.mcp.listening", { port: String(status.port) })}</p>
          )}
          {status.enabled && !status.running && status.error && (
            <p className="mt-3 text-[13.5px] text-danger">{status.error}</p>
          )}
        </>
      )}
      {error && <p className="mt-2 text-[13px] text-danger">{error}</p>}
      {status?.enabled && (
        <div className="mt-6 border-t border-line pt-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-[15px] font-semibold">{t("settings.mcp.connect")}</h3>
            {commandConfig && (
              <Segmented
                label={t("settings.mcp.connect")}
                value={transport}
                options={[
                  { value: "http", label: t("settings.mcp.http") },
                  { value: "stdio", label: t("settings.mcp.stdio") },
                ]}
                onChange={setTransport}
              />
            )}
          </div>
          {transport === "stdio" && commandConfig ? (
            <>
              <p className="mt-2 text-[13.5px] text-muted">{t("settings.mcp.stdioDescription")}</p>
              <CodeBlock text={commandConfig} />
            </>
          ) : (
            <>
              <p className="mt-2 text-[13.5px] text-muted">{t("settings.mcp.httpDescription")}</p>
              <CodeBlock text={httpConfig} />
              <div className="mt-4 flex items-center gap-3">
                <SecondaryButton onClick={() => apply({ token: newMcpToken() })}>{t("settings.mcp.regenerate")}</SecondaryButton>
                <span className="text-[13px] text-muted">{t("settings.mcp.regenerateNote")}</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
