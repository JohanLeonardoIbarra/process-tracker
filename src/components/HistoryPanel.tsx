import { useState } from "react";
import { FolderPlus, Play, X } from "lucide-react";
import type { HistoryEntry, LibrarySnapshot } from "../types/process";

interface HistoryPanelProps {
  library: LibrarySnapshot;
  onLaunchHistory: (entry: HistoryEntry) => Promise<void>;
  onSaveHistoryToFolder: (
    entry: HistoryEntry,
    folderId: string | null
  ) => Promise<void>;
  onDeleteHistory: (id: string) => Promise<void>;
}

export function HistoryPanel({
  library,
  onLaunchHistory,
  onSaveHistoryToFolder,
  onDeleteHistory,
}: HistoryPanelProps) {
  const [savingId, setSavingId] = useState<string | null>(null);
  const [targetFolderId, setTargetFolderId] = useState<string>("");

  return (
    <div className="panel-wipe flex flex-col gap-2">
      <p className="m-0 px-4 text-[12px] leading-[17px] text-[#A1A1AA]">
        Ejecuciones recientes finalizadas o detenidas.
      </p>

      {library.history.length === 0 ? (
        <div className="liquid-surface-inner px-6 py-10 text-center text-[12px] text-[#A1A1AA]">
          Sin historial todavía.
        </div>
      ) : (
        <div className="liquid-surface-inner flex flex-col divide-y divide-white/[0.11] rounded-none">
          {library.history.map((entry) => {
            const fullCmd = entry.cwd
              ? `cd ${entry.cwd} && ${entry.command}`
              : entry.command;

            return (
              <div key={entry.id}>
                <article className="monolog-row group flex items-center justify-between gap-2 px-3 py-2.5">
                  <div className="flex min-w-0 flex-1 items-center text-left">
                    <span
                      title={entry.name}
                      className="font-mono-code truncate text-[13px] leading-[18px] text-[#FAFAFA]"
                    >
                      {entry.name || entry.command}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <span
                      title={fullCmd}
                      className="font-mono-code block max-w-[145px] truncate rounded-full border border-white/[0.11] bg-white/[0.08] px-2 py-0.5 text-[12px] leading-4 text-[#E4E4E7]"
                    >
                      {entry.command}
                    </span>

                    <button
                      type="button"
                      title="Guardar en carpeta"
                      aria-label={`Guardar ${entry.name} en carpeta`}
                      onClick={() => {
                        if (savingId === entry.id) {
                          setSavingId(null);
                        } else {
                          setSavingId(entry.id);
                          setTargetFolderId(library.folders[0]?.id ?? "");
                        }
                      }}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA] transition-colors"
                    >
                      <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      title="Quitar del historial"
                      aria-label={`Quitar ${entry.name} del historial`}
                      onClick={() => onDeleteHistory(entry.id)}
                      className="hidden h-7 w-7 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-white/10 hover:text-[#FF453A] group-hover:inline-flex transition-colors"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      title={`Iniciar ${entry.name}`}
                      aria-label={`Iniciar ${entry.name}`}
                      onClick={() => onLaunchHistory(entry)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA] transition-colors"
                    >
                      <Play
                        className="h-3.5 w-3.5 fill-current"
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                </article>

                {savingId === entry.id && (
                  <div className="folder-process-glass flex items-center gap-2 border-t border-white/[0.08] px-3 py-2">
                    <select
                      aria-label="Seleccionar carpeta"
                      value={targetFolderId}
                      onChange={(e) => setTargetFolderId(e.target.value)}
                      className="min-w-0 flex-1 rounded-none border border-white/[0.11] bg-white/[0.06] px-2 py-1 text-[12px] text-[#FAFAFA] focus:border-[#E4E4E7] focus:outline-none"
                    >
                      <option value="" className="bg-[#141418] text-[#FAFAFA]">
                        Sin carpeta
                      </option>
                      {library.folders.map((f) => (
                        <option
                          key={f.id}
                          value={f.id}
                          className="bg-[#141418] text-[#FAFAFA]"
                        >
                          {f.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={async () => {
                        await onSaveHistoryToFolder(
                          entry,
                          targetFolderId || null
                        );
                        setSavingId(null);
                      }}
                      className="rounded-none border border-white/[0.16] bg-[#27272A] px-2.5 py-1 text-[12px] font-medium text-[#FAFAFA] hover:bg-[#323236]"
                    >
                      Guardar
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
