import type { ManagedProcessSummary } from "../types/process";
import { ProcessCard } from "./ProcessCard";

interface ActiveProcessListProps {
  processes: ManagedProcessSummary[];
  busyIds: Set<string>;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRestart: (id: string) => void;
  onClose: (id: string) => void;
  onOpenLogs: (proc: ManagedProcessSummary) => void;
  onOpenPort: (port: number) => void;
  onOpenNewModal: () => void;
}

export function ActiveProcessList({
  processes,
  busyIds,
  onPause,
  onResume,
  onRestart,
  onClose,
  onOpenLogs,
  onOpenPort,
  onOpenNewModal,
}: ActiveProcessListProps) {
  if (processes.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-5 py-8 text-center">
        <p className="m-0 text-[12px] text-[#5F6B76]">
          Sin procesos activos
        </p>
        <button
          type="button"
          onClick={onOpenNewModal}
          className="mt-2.5 h-7 rounded-[5px] border border-[#0B5A62] bg-[#FFFFFF] px-3 text-[12px] font-semibold text-[#0B5A62] hover:bg-[#E3E9ED] transition-colors"
        >
          Lanzar proceso
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto py-0.5">
      {processes.map((proc) => (
        <ProcessCard
          key={proc.id}
          process={proc}
          busy={busyIds.has(proc.id)}
          onPause={onPause}
          onResume={onResume}
          onRestart={onRestart}
          onClose={onClose}
          onOpenLogs={onOpenLogs}
          onOpenPort={onOpenPort}
        />
      ))}
    </div>
  );
}
