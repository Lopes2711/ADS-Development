'use client';

import { useState, useTransition } from 'react';
import { optimizeRoomAllocationAction } from '@/app/actions/rooms';

interface RoomOptimizationButtonProps {
  scheduleId?: string;
}

export function RoomOptimizationButton({ scheduleId }: RoomOptimizationButtonProps) {
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  const handleOptimize = () => {
    setMessage(null);
    setIsError(false);
    startTransition(async () => {
      try {
        const result = await optimizeRoomAllocationAction(scheduleId);
        setMessage(
          result.status === 'EMPTY'
            ? 'Não existem aulas para otimizar.'
            : result.unassignedCount > 0
              ? result.assignedCount + ' aulas com sala; ' + result.unassignedCount + ' ficaram por atribuir.'
              : 'Alocação concluída. ' + result.assignedCount + ' aulas têm sala.',
        );
      } catch (error) {
        setIsError(true);
        setMessage(error instanceof Error ? error.message : 'Não foi possível otimizar as salas.');
      }
    });
  };

  return (
    <div className="flex flex-col items-start gap-2 sm:items-end">
      <button
        type="button"
        onClick={handleOptimize}
        disabled={isPending}
        className="rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white transition hover:bg-slate-700 disabled:cursor-wait disabled:opacity-60"
      >
        {isPending
          ? 'A otimizar…'
          : scheduleId
            ? 'Otimizar salas deste cenário'
            : 'Otimizar salas automaticamente'}
      </button>
      {message && (
        <p
          role="status"
          aria-live="polite"
          className={'max-w-md text-xs ' + (isError ? 'text-rose-700' : 'text-slate-600')}
        >
          {message}
        </p>
      )}
    </div>
  );
}
