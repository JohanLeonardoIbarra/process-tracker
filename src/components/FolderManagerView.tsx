import { useEffect, useState } from "react";
import type {
  CommandFolder,
  HistoryEntry,
  LibrarySnapshot,
  SavedCommand,
} from "../types/process";

interface FolderManagerViewProps {
  library: LibrarySnapshot;
  onClose: () => void;
  onCreateFolder: (name: string) => Promise<void>;
  onDeleteFolder: (id: string) => Promise<void>;
  onSaveHistoryToFolder: (entry: HistoryEntry, folderId: string | null) => Promise<void>;
  onDeleteSavedCommand: (id: string) => Promise<void>;
  onLaunchSavedCommand: (id: string) => Promise<void>;
  onLaunchHistory: (entry: HistoryEntry) => Promise<void>;
  onDeleteHistory: (id: string) => Promise<void>;
}

function formatWhen(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  const now = new Date();
  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  if (sameDay) {
    return dt.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    dt.getFullYear() === yesterday.getFullYear() &&
    dt.getMonth() === yesterday.getMonth() &&
    dt.getDate() === yesterday.getDate()
  ) {
    return "Ayer";
  }
  return dt.toLocaleDateString("es-ES", { day: "2-digit", month: "short" });
}

export function FolderManagerView({
  library,
  onClose,
  onCreateFolder,
  onDeleteFolder,
  onSaveHistoryToFolder,
  onDeleteSavedCommand,
  onLaunchSavedCommand,
  onLaunchHistory,
  onDeleteHistory,
}: FolderManagerViewProps) {
  // "__recents__" | "__unfiled__" | folder.id
  const [selectedView, setSelectedView] = useState<string>("__recents__");
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [savingHistoryId, setSavingHistoryId] = useState<string | null>(null);
  const [targetFolderId, setTargetFolderId] = useState<string>("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleAddFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    await onCreateFolder(trimmed);
    setNewFolderName("");
    setAddingFolder(false);
  };

  const activeFolder: CommandFolder | undefined = library.folders.find(
    (f) => f.id === selectedView
  );

  const visibleSaved: SavedCommand[] =
    selectedView === "__unfiled__"
      ? library.saved_commands.filter((c) => !c.folder_id)
      : activeFolder
        ? library.saved_commands.filter((c) => c.folder_id === activeFolder.id)
        : [];

  const unfiledCount = library.saved_commands.filter((c) => !c.folder_id).length;

  return (
    <div role="dialog" aria-label="Historial" className="flex flex-1 flex-col overflow-hidden bg-[#FAFBFC]">
      {/* Exact 32px modal header */}
      <div
        data-tauri-drag-region
        className="flex h-8 shrink-0 items-center justify-between border-b border-[#DCE2E7] pl-2.5"
      >
        <h2 className="m-0 text-[12px] font-semibold leading-4 text-[#17212B]">
          Historial
        </h2>
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => setAddingFolder((v) => !v)}
            title="Crear carpeta"
            className="h-8 px-2 border-0 bg-[#FAFBFC] text-[11px] font-medium text-[#0B5A62] hover:bg-[#E3E9ED] transition-colors"
          >
            + Carpeta
          </button>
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
      </div>

      {/* Inline create folder strip */}
      {addingFolder && (
        <form
          onSubmit={handleAddFolder}
          className="flex shrink-0 items-center gap-1.5 border-b border-[#DCE2E7] bg-[#F2F5F7] px-2 py-1.5"
        >
          <input
            autoFocus
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Nombre de carpeta"
            className="h-6 flex-1 min-w-0 rounded-[4px] border border-[#8593A0] bg-[#FFFFFF] px-2 text-[12px] text-[#17212B]"
          />
          <button
            type="submit"
            className="h-6 rounded-[4px] border border-[#0B5A62] bg-[#FFFFFF] px-2 text-[11px] font-semibold text-[#0B5A62] hover:bg-[#E3E9ED]"
          >
            Crear
          </button>
        </form>
      )}

      {/* Compact folder selector strip */}
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[#DCE2E7] px-2 py-1.5">
        <button
          type="button"
          onClick={() => setSelectedView("__recents__")}
          className={`shrink-0 rounded-[5px] border-0 px-2 py-0.5 text-[11px] transition-colors ${
            selectedView === "__recents__"
              ? "bg-[#E3E9ED] font-semibold text-[#17212B]"
              : "bg-transparent text-[#4B5965] hover:bg-[#E3E9ED]"
          }`}
        >
          Recientes
        </button>

        {library.folders.map((folder) => {
          const isSelected = selectedView === folder.id;
          return (
            <div key={folder.id} className="flex shrink-0 items-center">
              <button
                type="button"
                onClick={() => setSelectedView(folder.id)}
                className={`rounded-[5px] border-0 px-2 py-0.5 text-[11px] transition-colors ${
                  isSelected
                    ? "bg-[#E3E9ED] font-semibold text-[#0B5A62]"
                    : "bg-transparent text-[#4B5965] hover:bg-[#E3E9ED]"
                }`}
              >
                {folder.name}
              </button>
            </div>
          );
        })}

        {unfiledCount > 0 && (
          <button
            type="button"
            onClick={() => setSelectedView("__unfiled__")}
            className={`shrink-0 rounded-[5px] border-0 px-2 py-0.5 text-[11px] transition-colors ${
              selectedView === "__unfiled__"
                ? "bg-[#E3E9ED] font-semibold text-[#17212B]"
                : "bg-transparent text-[#4B5965] hover:bg-[#E3E9ED]"
            }`}
          >
            Guardados
          </button>
        )}
      </div>

      {/* Folder action strip when viewing a custom folder */}
      {activeFolder && (
        <div className="flex shrink-0 items-center justify-between border-b border-[#DCE2E7] bg-[#F4F6F8] px-2.5 py-1 text-[11px] text-[#5F6B76]">
          <span>
            {visibleSaved.length} comando{visibleSaved.length === 1 ? "" : "s"}
          </span>
          <button
            type="button"
            onClick={async () => {
              await onDeleteFolder(activeFolder.id);
              setSelectedView("__recents__");
            }}
            className="border-0 bg-transparent px-1 text-[11px] text-[#A3241B] hover:underline"
          >
            Eliminar carpeta
          </button>
        </div>
      )}

      {/* Rows list */}
      <div className="flex-1 overflow-y-auto py-0.5">
        {selectedView === "__recents__" ? (
          library.history.length === 0 ? (
            <div className="py-8 text-center text-[12px] text-[#5F6B76]">
              Sin historial todavía
            </div>
          ) : (
            library.history.map((h) => (
              <div key={h.id}>
                <div className="group flex h-[30px] items-center gap-1.5 pl-2.5 pr-1 hover:bg-[#F2F5F7] transition-colors">
                  <span
                    title={`${h.command}\n${h.cwd || "PATH"} · ${h.shell}`}
                    className="font-mono-code flex-1 min-w-0 truncate text-[12px] text-[#17212B]"
                  >
                    {h.command}
                  </span>

                  <span className="shrink-0 text-[11px] text-[#5F6B76]">
                    {formatWhen(h.last_used_at)}
                  </span>

                  <button
                    type="button"
                    title="Guardar en carpeta"
                    aria-label={`Guardar ${h.command} en carpeta`}
                    onClick={() => {
                      if (savingHistoryId === h.id) {
                        setSavingHistoryId(null);
                      } else {
                        setSavingHistoryId(h.id);
                        setTargetFolderId(library.folders[0]?.id ?? "");
                      }
                    }}
                    className="flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[#5F6B76] opacity-70 hover:opacity-100 hover:bg-[#E3E9ED] hover:text-[#0B5A62] transition-colors"
                  >
                    <svg
                      aria-hidden="true"
                      width="12"
                      height="12"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinejoin="round"
                    >
                      <path d="M2 4h4l1.5 1.8H14V13H2z" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    title="Quitar del historial"
                    aria-label={`Quitar ${h.command}`}
                    onClick={() => onDeleteHistory(h.id)}
                    className="hidden group-hover:flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[#5F6B76] hover:bg-[#E3E9ED] hover:text-[#A3241B]"
                  >
                    <svg
                      aria-hidden="true"
                      width="10"
                      height="10"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    >
                      <path d="M4 4l8 8M12 4l-8 8" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    title="Relanzar"
                    aria-label={`Relanzar ${h.command}`}
                    onClick={() => onLaunchHistory(h)}
                    className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[#4B5965] hover:bg-[#E3E9ED] transition-colors"
                  >
                    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 14 14">
                      <path d="M3 1.5l9 5.5-9 5.5z" fill="currentColor" />
                    </svg>
                  </button>
                </div>

                {savingHistoryId === h.id && (
                  <div className="flex items-center gap-1.5 border-y border-[#DCE2E7] bg-[#F2F5F7] px-2.5 py-1.5">
                    <select
                      value={targetFolderId}
                      onChange={(e) => setTargetFolderId(e.target.value)}
                      className="h-6 flex-1 min-w-0 rounded-[4px] border border-[#8593A0] bg-[#FFFFFF] px-1.5 text-[11px] text-[#17212B]"
                    >
                      <option value="">Sin carpeta</option>
                      {library.folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={async () => {
                        await onSaveHistoryToFolder(h, targetFolderId || null);
                        setSavingHistoryId(null);
                      }}
                      className="h-6 rounded-[4px] border border-[#0B5A62] bg-[#FFFFFF] px-2 text-[11px] font-semibold text-[#0B5A62] hover:bg-[#E3E9ED]"
                    >
                      Guardar
                    </button>
                  </div>
                )}
              </div>
            ))
          )
        ) : visibleSaved.length === 0 ? (
          <div className="py-8 text-center text-[12px] text-[#5F6B76]">
            Carpeta vacía
          </div>
        ) : (
          visibleSaved.map((cmd) => (
            <div
              key={cmd.id}
              className="group flex h-[30px] items-center gap-1.5 pl-2.5 pr-1 hover:bg-[#F2F5F7] transition-colors"
            >
              <span
                title={`${cmd.command}\n${cmd.cwd || "PATH"} · ${cmd.shell}`}
                className="font-mono-code flex-1 min-w-0 truncate text-[12px] text-[#17212B]"
              >
                {cmd.name !== cmd.command ? cmd.name : cmd.command}
              </span>

              <span className="shrink-0 text-[10px] uppercase text-[#5F6B76]">
                {cmd.shell}
              </span>

              <button
                type="button"
                title="Eliminar comando"
                aria-label={`Eliminar ${cmd.name}`}
                onClick={() => onDeleteSavedCommand(cmd.id)}
                className="hidden group-hover:flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[#5F6B76] hover:bg-[#E3E9ED] hover:text-[#A3241B]"
              >
                <svg
                  aria-hidden="true"
                  width="10"
                  height="10"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                >
                  <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
              </button>

              <button
                type="button"
                title="Lanzar"
                aria-label={`Lanzar ${cmd.name}`}
                onClick={() => onLaunchSavedCommand(cmd.id)}
                className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[#4B5965] hover:bg-[#E3E9ED] transition-colors"
              >
                <svg aria-hidden="true" width="12" height="12" viewBox="0 0 14 14">
                  <path d="M3 1.5l9 5.5-9 5.5z" fill="currentColor" />
                </svg>
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
