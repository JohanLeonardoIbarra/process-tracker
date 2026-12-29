import type { ManagedProcessSummary } from "../types/process";
import { ProcessCard } from "./ProcessCard";
import { ShimmerLabel } from "./ShimmerText";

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
      <div className="liquid-surface-inner flex flex-col items-center justify-center gap-3 px-6 py-10 text-center">
        <p className="m-0 text-[12px] text-[#A1A1AA]">
          Sin procesos activos en ejecución
        </p>
        <button
          type="button"
          onClick={onOpenNewModal}
          className="kinetic-btn liquid-pill-glass rounded-none px-4 py-1.5 text-[12px] font-medium text-[#FAFAFA]"
        >
          <ShimmerLabel text="Lanzar proceso" />
        </button>
      </div>
    );
  }

  return (
    <div className="liquid-surface-inner flex flex-col divide-y divide-white/[0.11] overflow-hidden rounded-none">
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
