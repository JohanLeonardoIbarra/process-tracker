import { useEffect, useState } from "react";
import { api } from "../lib/tauri";
import type {
  CommandFolder,
  ShellType,
  StartProcessRequest,
} from "../types/process";

interface LaunchProcessModalProps {
  defaultShell: ShellType;
  folders: CommandFolder[];
  wslDistros: string[];
  onClose: () => void;
  onLaunch: (
    req: StartProcessRequest,
    saveToFolder: { enabled: boolean; folderId: string | null; newFolderName?: string }
  ) => Promise<void>;
}

export function LaunchProcessModal({
  defaultShell,
  folders,
  wslDistros,
  onClose,
  onLaunch,
}: LaunchProcessModalProps) {
  const [command, setCommand] = useState("");
  const [cwd, setCwd] = useState("");
  const [shell, setShell] = useState<ShellType>(defaultShell);
  const [wslDistro, setWslDistro] = useState(wslDistros[0] ?? "");
  const [saveEnabled, setSaveEnabled] = useState(false);
  const [folderId, setFolderId] = useState<string>(folders[0]?.id ?? "");
  const [newFolderName, setNewFolderName] = useState("");
  const [missingCmd, setMissingCmd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handlePickDir = async () => {
    try {
      const picked = await api.pickDirectory(cwd || undefined);
      if (picked) setCwd(picked);
    } catch {
      // Canceled
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!command.trim()) {
      setMissingCmd(true);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onLaunch(
        {
          name: null,
          command: command.trim(),
          shell,
          cwd: cwd.trim() || null,
          wsl_distro: shell === "wsl" ? wslDistro.trim() || null : null,
          port_hint: null,
          source: "ui",
        },
        {
          enabled: saveEnabled,
          folderId: folderId && folderId !== "__new__" ? folderId : null,
          newFolderName:
            folderId === "__new__" ? newFolderName.trim() || undefined : undefined,
        }
      );
      onClose();
    } catch (err) {
      setError(typeof err === "string" ? err : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div role="dialog" aria-label="Nuevo proceso" className="flex flex-1 flex-col overflow-hidden bg-[#FAFBFC]">
      <div
        data-tauri-drag-region
        className="flex h-8 shrink-0 items-center justify-between border-b border-[#DCE2E7] pl-2.5"
      >
        <h2 className="m-0 text-[12px] font-semibold leading-4 text-[#17212B]">
          Nuevo proceso
        </h2>
        <button
          type="button"
          aria-label="Cerrar"
          onClick={onClose}
          className="flex h-8 w-8 items-center justify-center border-0 bg-[#FAFBFC] text-[#4B5965] hover:bg-[#E3E9ED] transition-colors"
        >
          <svg
            aria-hidden="true"
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
          </svg>
        </button>
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex flex-1 flex-col gap-1.5 overflow-y-auto p-2"
      >
        {error && (
          <div className="rounded-[5px] border border-[#A3241B]/40 bg-[#A3241B]/5 px-2 py-1 text-[11px] text-[#A3241B]">
            {error}
          </div>
        )}

        <input
          type="text"
          autoFocus
          aria-label="Comando"
          value={command}
          onChange={(e) => {
            setCommand(e.target.value);
            if (missingCmd) setMissingCmd(false);
          }}
          placeholder="Comando"
          autoComplete="off"
          spellCheck={false}
          style={{ borderColor: missingCmd ? "#A3241B" : "#8593A0" }}
          className="font-mono-code h-7 w-full rounded-[5px] border bg-[#FFFFFF] px-2 text-[12px] text-[#17212B] placeholder:text-[#5F6B76]"
        />

        <div className="flex gap-1.5">
          <input
            type="text"
            aria-label="Directorio"
            value={cwd}
            onChange={(e) => setCwd(e.target.value)}
            placeholder="Directorio (vacío: PATH)"
            autoComplete="off"
            spellCheck={false}
            className="font-mono-code h-7 flex-1 min-w-0 rounded-[5px] border border-[#8593A0] bg-[#FFFFFF] px-2 text-[12px] text-[#17212B] placeholder:text-[#5F6B76]"
          />
          <button
            type="button"
            title="Elegir directorio"
            aria-label="Elegir directorio"
            onClick={handlePickDir}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] border border-[#C3CCD4] bg-[#FFFFFF] text-[#4B5965] hover:bg-[#E3E9ED] transition-colors"
          >
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            >
              <path d="M2 4h4l1.5 1.8H14V13H2z" />
            </svg>
          </button>
        </div>

        <div className="flex gap-1.5">
          <select
            aria-label="Shell"
            value={shell}
            onChange={(e) => setShell(e.target.value as ShellType)}
            className="h-7 flex-1 min-w-0 rounded-[5px] border border-[#8593A0] bg-[#FFFFFF] px-1.5 text-[12px] text-[#17212B]"
          >
            <option value="ps1">PowerShell (ps1)</option>
            <option value="wsl">WSL</option>
            <option value="cmd">cmd</option>
          </select>

          {shell === "wsl" && wslDistros.length > 0 && (
            <select
              aria-label="Distribución WSL"
              value={wslDistro}
              onChange={(e) => setWslDistro(e.target.value)}
              className="h-7 max-w-[125px] rounded-[5px] border border-[#8593A0] bg-[#FFFFFF] px-1.5 text-[12px] text-[#17212B]"
            >
              <option value="">Default WSL</option>
              {wslDistros.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="h-7 shrink-0 rounded-[5px] border border-[#0B5A62] bg-[#FFFFFF] px-3 text-[12px] font-semibold text-[#0B5A62] hover:bg-[#E3E9ED] disabled:opacity-50 transition-colors"
          >
            {submitting ? "..." : "Lanzar"}
          </button>
        </div>

        {/* Compact optional save to folder */}
        <div className="mt-1 border-t border-[#DCE2E7] pt-1.5 space-y-1.5">
          <label className="flex h-6 cursor-pointer items-center gap-1.5 text-[12px] text-[#4B5965]">
            <input
              type="checkbox"
              checked={saveEnabled}
              onChange={(e) => setSaveEnabled(e.target.checked)}
              className="m-0 h-3.5 w-3.5 accent-[#0B5A62]"
            />
            <span>Guardar en carpeta</span>
          </label>

          {saveEnabled && (
            <div className="flex flex-col gap-1.5">
              <select
                aria-label="Carpeta destino"
                value={folderId}
                onChange={(e) => setFolderId(e.target.value)}
                className="h-7 w-full rounded-[5px] border border-[#8593A0] bg-[#FFFFFF] px-1.5 text-[12px] text-[#17212B]"
              >
                <option value="">Sin carpeta</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
                <option value="__new__">+ Nueva carpeta...</option>
              </select>

              {folderId === "__new__" && (
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Nombre de la carpeta"
                  className="h-7 w-full rounded-[5px] border border-[#8593A0] bg-[#FFFFFF] px-2 text-[12px] text-[#17212B] placeholder:text-[#5F6B76]"
                />
              )}
            </div>
          )}
        </div>
      </form>
    </div>
  );
}
