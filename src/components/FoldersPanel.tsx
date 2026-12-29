import { useState } from "react";
import { ChevronDown, Pencil, Play, Plus, Trash2 } from "lucide-react";
import type { LibrarySnapshot, SavedCommand } from "../types/process";

interface FoldersPanelProps {
  library: LibrarySnapshot;
  onCreateFolder: (name: string) => Promise<void>;
  onDeleteFolder: (id: string) => Promise<void>;
  onLaunchSavedCommand: (id: string) => Promise<void>;
  onEditSavedCommand: (cmd: SavedCommand) => void;
  onDeleteSavedCommand: (id: string) => Promise<void>;
}

interface FolderGroup {
  id: string;
  name: string;
  commands: SavedCommand[];
  deletable: boolean;
}

export function FoldersPanel({
  library,
  onCreateFolder,
  onDeleteFolder,
  onLaunchSavedCommand,
  onEditSavedCommand,
  onDeleteSavedCommand,
}: FoldersPanelProps) {
  const unfiled = library.saved_commands.filter((c) => !c.folder_id);

  const groups: FolderGroup[] = [
    ...library.folders.map((f) => ({
      id: f.id,
      name: f.name,
      commands: library.saved_commands.filter((c) => c.folder_id === f.id),
      deletable: true,
    })),
    ...(unfiled.length > 0
      ? [
          {
            id: "__unfiled__",
            name: "Sin carpeta",
            commands: unfiled,
            deletable: false,
          },
        ]
      : []),
  ];

  const [openFolderId, setOpenFolderId] = useState<string | null>(
    () => groups[0]?.id ?? null
  );
  const [confirmDeleteCmdId, setConfirmDeleteCmdId] = useState<string | null>(
    null
  );
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<
    string | null
  >(null);
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");

  const handleAddFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    await onCreateFolder(trimmed);
    setNewFolderName("");
    setAddingFolder(false);
  };

  return (
    <div className="panel-wipe flex flex-col gap-2">
      {/* Subtitle + create folder trigger */}
      <div className="flex items-center justify-between gap-2 px-4">
        <p className="m-0 text-[12px] leading-[17px] text-[#A1A1AA]">
          Accesos rápidos a carpetas con scripts de arranque.
        </p>
        <button
          type="button"
          onClick={() => setAddingFolder((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1 rounded-none border border-white/[0.11] bg-white/[0.06] px-2 py-1 text-[11px] font-medium text-[#E4E4E7] hover:bg-white/10 hover:text-[#FAFAFA] transition-colors"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          <span>Carpeta</span>
        </button>
      </div>

      {/* Inline create folder form */}
      {addingFolder && (
        <form
          onSubmit={handleAddFolder}
          className="mx-4 flex items-center gap-1.5 border border-white/[0.11] bg-white/[0.04] p-1.5"
        >
          <input
            autoFocus
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Nombre de la carpeta"
            className="min-w-0 flex-1 rounded-none border border-white/[0.11] bg-white/[0.06] px-2 py-1 text-[12px] text-[#FAFAFA] placeholder:text-[#A1A1AA]/60 focus:border-[#E4E4E7] focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-none border border-white/[0.16] bg-[#27272A] px-2.5 py-1 text-[11px] font-medium text-[#FAFAFA] hover:bg-[#323236]"
          >
            Crear
          </button>
        </form>
      )}

      {groups.length === 0 ? (
        <div className="liquid-surface-inner px-6 py-10 text-center text-[12px] text-[#A1A1AA]">
          Sin carpetas ni scripts guardados todavía.
        </div>
      ) : (
        <div className="liquid-surface-inner flex flex-col divide-y divide-white/[0.11] overflow-hidden rounded-none">
          {groups.map((group) => {
            const isOpen = openFolderId === group.id;
            const isConfirmingFolder = confirmDeleteFolderId === group.id;

            return (
              <div
                key={group.id}
                className={`folder-accordion-item ${isOpen ? "is-open" : ""}`}
              >
                <div className="monolog-row flex items-center">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => {
                      setConfirmDeleteCmdId(null);
                      setConfirmDeleteFolderId(null);
                      setOpenFolderId(isOpen ? null : group.id);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent px-3 py-3 text-left focus-visible:outline-none"
                  >
                    <ChevronDown
                      className="folder-accordion-chevron h-4 w-4 shrink-0 text-[#A1A1AA]"
                      aria-hidden="true"
                    />
                    <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
                      <h3 className="m-0 truncate text-[14px] font-semibold leading-5 tracking-[-0.01em] text-[#FAFAFA]">
                        {group.name}
                      </h3>
                      <span
                        aria-label={`${group.commands.length} scripts`}
                        className="font-mono-code shrink-0 text-[12px] leading-4 text-[#A1A1AA] tabular-nums"
                      >
                        {group.commands.length}
                      </span>
                    </div>
                  </button>

                  {group.deletable && (
                    <div className="flex shrink-0 items-center pr-2">
                      {isConfirmingFolder ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              await onDeleteFolder(group.id);
                              setConfirmDeleteFolderId(null);
                              if (openFolderId === group.id) setOpenFolderId(null);
                            }}
                            className="rounded-none border-0 bg-transparent px-1.5 py-0.5 text-[11px] font-medium text-[#FF453A] hover:bg-[#FF453A]/15"
                          >
                            Sí
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteFolderId(null)}
                            className="rounded-none border-0 bg-transparent px-1.5 py-0.5 text-[11px] font-medium text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA]"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          title={`Eliminar carpeta ${group.name}`}
                          aria-label={`Eliminar carpeta ${group.name}`}
                          onClick={() => setConfirmDeleteFolderId(group.id)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA]/70 hover:bg-white/10 hover:text-[#FF453A] transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="folder-accordion-body">
                  <div className="folder-accordion-inner folder-process-glass border-t border-white/[0.08]">
                    {group.commands.length === 0 ? (
                      <div className="px-4 py-3 text-[12px] text-[#A1A1AA]">
                        Carpeta vacía
                      </div>
                    ) : (
                      <ul className="m-0 list-none divide-y divide-white/[0.07] p-0">
                        {group.commands.map((cmd) => {
                          const isConfirming = confirmDeleteCmdId === cmd.id;
                          return (
                            <li
                              key={cmd.id}
                              className="flex items-center justify-between gap-2 px-4 py-2"
                            >
                              <div
                                title={`${cmd.name}\n${cmd.command}\n${cmd.cwd || "PATH"} · ${cmd.shell}`}
                                className="flex min-w-0 flex-1 items-center justify-between gap-2"
                              >
                                <span className="font-mono-code shrink-0 text-[12px] text-[#FAFAFA]">
                                  {cmd.name || cmd.command}
                                </span>
                                {cmd.name && cmd.name !== cmd.command && (
                                  <span className="font-mono-code truncate text-[12px] text-[#A1A1AA]">
                                    {cmd.command}
                                  </span>
                                )}
                              </div>

                              {isConfirming ? (
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <span className="text-[12px] font-medium text-[#A1A1AA]">
                                    ¿Eliminar?
                                  </span>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await onDeleteSavedCommand(cmd.id);
                                      setConfirmDeleteCmdId(null);
                                    }}
                                    className="rounded-none border-0 bg-transparent px-1.5 py-0.5 text-[12px] font-medium text-[#FF453A] hover:bg-[#FF453A]/15 transition-colors"
                                  >
                                    Sí
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteCmdId(null)}
                                    className="rounded-none border-0 bg-transparent px-1.5 py-0.5 text-[12px] font-medium text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA] transition-colors"
                                  >
                                    No
                                  </button>
                                </div>
                              ) : (
                                <div className="flex shrink-0 items-center gap-0.5">
                                  <button
                                    type="button"
                                    title={`Iniciar ${cmd.name}`}
                                    aria-label={`Iniciar ${cmd.name}`}
                                    onClick={() => onLaunchSavedCommand(cmd.id)}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA] transition-colors"
                                  >
                                    <Play
                                      className="h-3.5 w-3.5 fill-current"
                                      aria-hidden="true"
                                    />
                                  </button>
                                  <button
                                    type="button"
                                    title={`Editar ${cmd.name}`}
                                    aria-label={`Editar ${cmd.name}`}
                                    onClick={() => onEditSavedCommand(cmd)}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA] transition-colors"
                                  >
                                    <Pencil
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                  </button>
                                  <button
                                    type="button"
                                    title={`Eliminar ${cmd.name}`}
                                    aria-label={`Eliminar ${cmd.name}`}
                                    onClick={() => setConfirmDeleteCmdId(cmd.id)}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-white/10 hover:text-[#FF453A] transition-colors"
                                  >
                                    <Trash2
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                  </button>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
