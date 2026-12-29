import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronDown, FolderOpen } from "lucide-react";
import { api } from "../lib/tauri";
import type {
  CommandFolder,
  SaveCommandRequest,
  SavedCommand,
  ShellType,
  StartProcessRequest,
  UpdateSavedCommandRequest,
} from "../types/process";
import { ShimmerLabel } from "./ShimmerText";

export interface OverlayOrigin {
  originX: number;
  originY: number;
  sx: number;
  sy: number;
}

interface LaunchProcessModalProps {
  open: boolean;
  closing: boolean;
  origin: OverlayOrigin;
  defaultShell: ShellType;
  folders: CommandFolder[];
  wslDistros: string[];
  editingCommand: SavedCommand | null;
  onNaturalHeightChange?: (height: number) => void;
  onClose: () => void;
  onLaunch: (
    req: StartProcessRequest,
    saveToFolder: { enabled: boolean; folderId: string | null; newFolderName?: string }
  ) => Promise<void>;
  onSaveOnly: (
    req: SaveCommandRequest,
    newFolderName?: string
  ) => Promise<void>;
  onUpdateSaved: (
    req: UpdateSavedCommandRequest,
    newFolderName?: string
  ) => Promise<void>;
}

export function LaunchProcessModal({
  open,
  closing,
  origin,
  defaultShell,
  folders,
  wslDistros,
  editingCommand,
  onNaturalHeightChange,
  onClose,
  onLaunch,
  onSaveOnly,
  onUpdateSaved,
}: LaunchProcessModalProps) {
  const [name, setName] = useState("");
  const [cwd, setCwd] = useState("");
  const [command, setCommand] = useState("");
  const [shell, setShell] = useState<ShellType>(defaultShell);
  const [wslDistro, setWslDistro] = useState(wslDistros[0] ?? "");
  const [folderId, setFolderId] = useState<string>("");
  const [newFolderName, setNewFolderName] = useState("");
  const [missingCmd, setMissingCmd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fieldsRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);

  const isEditing = Boolean(editingCommand);

  // Measure the creation/edit form's natural content height (matches design syncPopoverMinHeight)
  useEffect(() => {
    if (!onNaturalHeightChange) return;
    const measure = () => {
      const topH = fieldsRef.current?.offsetHeight ?? 0;
      const footH = footerRef.current?.offsetHeight ?? 0;
      if (topH > 0 && footH > 0) {
        // p-4 (32px) + gap-3 (12px) = 44px
        onNaturalHeightChange(Math.ceil(topH + footH + 44));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (fieldsRef.current) ro.observe(fieldsRef.current);
    if (footerRef.current) ro.observe(footerRef.current);
    return () => ro.disconnect();
  }, [onNaturalHeightChange, open, shell, folderId, error, isEditing]);

  // Sync fields whenever overlay opens or editing target changes
  useEffect(() => {
    if (!open) return;
    setError(null);
    setMissingCmd(false);
    setNewFolderName("");
    if (scrollRef.current) scrollRef.current.scrollTop = 0;

    if (editingCommand) {
      setName(editingCommand.name);
      setCwd(editingCommand.cwd ?? "");
      setCommand(editingCommand.command);
      setShell(editingCommand.shell);
      setWslDistro(editingCommand.wsl_distro ?? wslDistros[0] ?? "");
      setFolderId(editingCommand.folder_id ?? "");
    } else {
      setName("");
      setCwd("");
      setCommand("");
      setShell(defaultShell);
      setWslDistro(wslDistros[0] ?? "");
      setFolderId("");
    }

    const t = setTimeout(() => {
      nameInputRef.current?.focus({ preventScroll: true });
    }, 150);
    return () => clearTimeout(t);
  }, [open, editingCommand, defaultShell, wslDistros]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const handlePickDir = async () => {
    try {
      const picked = await api.pickDirectory(cwd || undefined);
      if (picked) setCwd(picked);
    } catch {
      // Canceled
    }
  };

  const resolvedFolder = () => ({
    folderId: folderId && folderId !== "__new__" ? folderId : null,
    newFolderName:
      folderId === "__new__" ? newFolderName.trim() || undefined : undefined,
  });

  const handleSaveOnly = async () => {
    if (!command.trim()) {
      setMissingCmd(true);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const target = resolvedFolder();
      await onSaveOnly(
        {
          folder_id: target.folderId,
          name: name.trim() || command.trim().split(/\s+/)[0] || "proceso",
          command: command.trim(),
          shell,
          cwd: cwd.trim() || null,
          wsl_distro: shell === "wsl" ? wslDistro.trim() || null : null,
          port_hint: null,
        },
        target.newFolderName
      );
      onClose();
    } catch (err) {
      setError(typeof err === "string" ? err : String(err));
    } finally {
      setSubmitting(false);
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
      const target = resolvedFolder();
      if (editingCommand) {
        await onUpdateSaved(
          {
            id: editingCommand.id,
            folder_id: target.folderId,
            name: name.trim() || editingCommand.name,
            command: command.trim(),
            shell,
            cwd: cwd.trim() || null,
            wsl_distro: shell === "wsl" ? wslDistro.trim() || null : null,
            port_hint: editingCommand.port_hint,
            env: editingCommand.env,
          },
          target.newFolderName
        );
      } else {
        const shouldSave = Boolean(target.folderId || target.newFolderName);
        await onLaunch(
          {
            name: name.trim() || null,
            command: command.trim(),
            shell,
            cwd: cwd.trim() || null,
            wsl_distro: shell === "wsl" ? wslDistro.trim() || null : null,
            port_hint: null,
            source: "ui",
          },
          {
            enabled: shouldSave,
            folderId: target.folderId,
            newFolderName: target.newFolderName,
          }
        );
      }
      onClose();
    } catch (err) {
      setError(typeof err === "string" ? err : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const overlayCls = open
    ? "liquid-overlay is-open"
    : closing
      ? "liquid-overlay is-closing"
      : "liquid-overlay";

  const overlayStyle = {
    "--origin-x": `${origin.originX.toFixed(1)}px`,
    "--origin-y": `${origin.originY.toFixed(1)}px`,
    "--sx": origin.sx.toFixed(4),
    "--sy": origin.sy.toFixed(4),
  } as CSSProperties;

  return (
    <div
      id="create-process-drawer"
      role="dialog"
      aria-label={isEditing ? "Editar proceso" : "Nuevo proceso"}
      aria-hidden={!open}
      className={overlayCls}
      style={overlayStyle}
    >
      <div ref={scrollRef} className="liquid-overlay-inner overflow-y-auto">
        <form
          onSubmit={handleSubmit}
          className="flex min-h-full flex-col justify-between gap-3 p-4"
        >
          <div ref={fieldsRef} className="flex flex-col gap-3.5">
            {/* Title aligned with the persistent Nuevo/Cerrar toggle at z-40 */}
            <div
              data-tauri-drag-region
              className="flex min-h-[36px] items-center justify-between border-b border-white/[0.11] pb-3 pr-[112px]"
            >
              <h2 className="m-0 text-[18px] font-semibold leading-6 tracking-[-0.02em] text-[#FAFAFA]">
                {isEditing ? "Editar proceso" : "Nuevo proceso"}
              </h2>
            </div>

            {error && (
              <div
                role="alert"
                className="border border-[#FF453A]/40 bg-[#FF453A]/10 px-2.5 py-1.5 text-[12px] text-[#FF8A80]"
              >
                {error}
              </div>
            )}

            <div className="flex flex-col gap-3">
              {/* Nombre */}
              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-[#FAFAFA]">
                  Nombre
                </span>
                <input
                  ref={nameInputRef}
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="api-gateway (opcional)"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono-code w-full rounded-none border border-white/[0.11] bg-white/[0.06] px-2.5 py-2 text-[12px] text-[#FAFAFA] placeholder:text-[#A1A1AA]/60 focus:border-[#E4E4E7] focus:outline-none"
                />
              </label>

              {/* Directorio */}
              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-[#FAFAFA]">
                  Directorio
                </span>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={cwd}
                    onChange={(e) => setCwd(e.target.value)}
                    placeholder="C:\Proyectos\mi-app (vacío: PATH)"
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono-code min-w-0 flex-1 rounded-none border border-white/[0.11] bg-white/[0.06] px-2.5 py-2 text-[12px] text-[#FAFAFA] placeholder:text-[#A1A1AA]/60 focus:border-[#E4E4E7] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handlePickDir}
                    title="Elegir directorio"
                    aria-label="Elegir directorio"
                    className="inline-flex w-9 shrink-0 items-center justify-center rounded-none border border-white/[0.11] bg-white/[0.06] text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA] transition-colors"
                  >
                    <FolderOpen className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </label>

              {/* Comando */}
              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-[#FAFAFA]">
                  Comando
                </span>
                <input
                  type="text"
                  required
                  value={command}
                  onChange={(e) => {
                    setCommand(e.target.value);
                    if (missingCmd) setMissingCmd(false);
                  }}
                  placeholder="npm run dev -- --port 4000"
                  autoComplete="off"
                  spellCheck={false}
                  className={`font-mono-code w-full rounded-none border bg-white/[0.06] px-2.5 py-2 text-[12px] text-[#FAFAFA] placeholder:text-[#A1A1AA]/60 focus:outline-none ${
                    missingCmd
                      ? "border-[#FF453A]"
                      : "border-white/[0.11] focus:border-[#E4E4E7]"
                  }`}
                />
              </label>

              {/* Shell + Carpeta row */}
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-[#FAFAFA]">
                    Shell
                  </span>
                  <div className="relative">
                    <select
                      aria-label="Shell"
                      value={shell}
                      onChange={(e) => setShell(e.target.value as ShellType)}
                      className="w-full appearance-none rounded-none border border-white/[0.11] bg-white/[0.06] py-2 pl-2.5 pr-7 text-[12px] text-[#FAFAFA] focus:border-[#E4E4E7] focus:outline-none"
                    >
                      <option value="ps1" className="bg-[#141418] text-[#FAFAFA]">
                        PowerShell
                      </option>
                      <option value="wsl" className="bg-[#141418] text-[#FAFAFA]">
                        WSL
                      </option>
                      <option value="cmd" className="bg-[#141418] text-[#FAFAFA]">
                        CMD
                      </option>
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A1A1AA]"
                      aria-hidden="true"
                    />
                  </div>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-[#FAFAFA]">
                    Carpeta
                  </span>
                  <div className="relative">
                    <select
                      aria-label="Carpeta destino"
                      value={folderId}
                      onChange={(e) => setFolderId(e.target.value)}
                      className="w-full appearance-none rounded-none border border-white/[0.11] bg-white/[0.06] py-2 pl-2.5 pr-7 text-[12px] text-[#FAFAFA] focus:border-[#E4E4E7] focus:outline-none"
                    >
                      <option value="" className="bg-[#141418] text-[#FAFAFA]">
                        Sin carpeta
                      </option>
                      {folders.map((f) => (
                        <option
                          key={f.id}
                          value={f.id}
                          className="bg-[#141418] text-[#FAFAFA]"
                        >
                          {f.name}
                        </option>
                      ))}
                      <option
                        value="__new__"
                        className="bg-[#141418] text-[#FAFAFA]"
                      >
                        + Nueva carpeta...
                      </option>
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A1A1AA]"
                      aria-hidden="true"
                    />
                  </div>
                </label>
              </div>

              {shell === "wsl" && wslDistros.length > 0 && (
                <label className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-[#FAFAFA]">
                    Distribución WSL
                  </span>
                  <div className="relative">
                    <select
                      aria-label="Distribución WSL"
                      value={wslDistro}
                      onChange={(e) => setWslDistro(e.target.value)}
                      className="w-full appearance-none rounded-none border border-white/[0.11] bg-white/[0.06] py-2 pl-2.5 pr-7 text-[12px] text-[#FAFAFA] focus:border-[#E4E4E7] focus:outline-none"
                    >
                      <option value="" className="bg-[#141418] text-[#FAFAFA]">
                        Default WSL
                      </option>
                      {wslDistros.map((d) => (
                        <option
                          key={d}
                          value={d}
                          className="bg-[#141418] text-[#FAFAFA]"
                        >
                          {d}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A1A1AA]"
                      aria-hidden="true"
                    />
                  </div>
                </label>
              )}

              {folderId === "__new__" && (
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Nombre de la nueva carpeta"
                  autoComplete="off"
                  className="w-full rounded-none border border-white/[0.11] bg-white/[0.06] px-2.5 py-2 text-[12px] text-[#FAFAFA] placeholder:text-[#A1A1AA]/60 focus:border-[#E4E4E7] focus:outline-none"
                />
              )}
            </div>
          </div>

          <div
            ref={footerRef}
            className="flex items-center justify-end gap-2 border-t border-white/[0.11] pt-3"
          >
            {!isEditing && (
              <button
                type="button"
                disabled={submitting}
                onClick={handleSaveOnly}
                className="rounded-none border border-white/[0.11] bg-white/[0.06] px-3 py-2 text-[12px] font-medium text-[#FAFAFA] hover:bg-white/10 disabled:opacity-45 transition-colors duration-[180ms]"
              >
                Guardar
              </button>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="kinetic-btn rounded-none border border-white/[0.16] bg-[#27272A] px-4 py-2 text-[12px] font-medium text-[#FAFAFA] shadow-[0_6px_20px_rgba(255,255,255,0.12)] hover:bg-[#323236] disabled:opacity-45"
            >
              <ShimmerLabel
                text={submitting ? "..." : isEditing ? "Guardar" : "Iniciar"}
              />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
