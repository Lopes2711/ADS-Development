'use client';

import { useState, useTransition } from 'react';
import { optimizeRoomAllocationAction } from '@/app/actions';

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
            : 'Solver ' + result.status + ': ' + result.assignedCount +
              ' aulas com sala, ' + result.unassignedCount +
              ' por atribuir. ' + result.notRequiredCount +
              ' não necessitam de sala. ' + result.changedCount + ' atribuições alteradas.',
        );
      } catch (error) {
        setIsError(true);
        setMessage(error instanceof Error ? error.message : 'Não foi possível otimizar as salas.');
      }
    });
  };

  return (
    <div className="flex flex-col items-end gap-2">
      <button
        type="button"
        onClick={handleOptimize}
        disabled={isPending}
        className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60"
      >
        {isPending ? 'A otimizar todas as salas…' : 'Otimizar alocação global'}
      </button>
      {message && (
        <p
          role="status"
          aria-live="polite"
          className={'max-w-md text-right text-xs ' + (isError ? 'text-rose-700' : 'text-slate-600')}
        >
          {message}
        </p>
      )}
    </div>
  );
}
