'use client';

import { useState, useTransition } from 'react';
import { optimizeSplitShiftScenarioAction } from '@/app/actions';

interface ScenarioRepairButtonProps {
  scheduleId: string;
  shiftId: string;
  shiftName: string;
}

function formatDelta(deltaMinutes: number): string {
  const sign = deltaMinutes > 0 ? '+' : deltaMinutes < 0 ? '−' : '';
  const absolute = Math.abs(deltaMinutes);
  const hours = Math.floor(absolute / 60);
  const minutes = absolute % 60;

  if (hours === 0) return sign + minutes + ' min';
  if (minutes === 0) return sign + hours + ' h';
  return sign + hours + ' h ' + minutes + ' min';
}

export function ScenarioRepairButton({
  scheduleId,
  shiftId,
  shiftName,
}: ScenarioRepairButtonProps) {
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  const handleRepair = () => {
    setFeedback(null);
    setIsError(false);

    startTransition(async () => {
      try {
        const result = await optimizeSplitShiftScenarioAction(scheduleId, shiftId);
        const change = formatDelta(result.deltaMinutes);
        const improvement =
          result.afterViolations - result.beforeViolations;

        let message =
          shiftName + ': ' + change + ' aplicado a ' +
          result.movedLessons.toLocaleString('pt-PT') + ' aulas. ' +
          'Violações: ' + result.beforeViolations.toLocaleString('pt-PT') +
          ' → ' + result.afterViolations.toLocaleString('pt-PT') +
          ' (' + (improvement > 0 ? '+' : '') + improvement.toLocaleString('pt-PT') + ').';

        if (result.roomOptimization) {
          message +=
            ' Salas: ' + result.roomOptimization.assignedCount.toLocaleString('pt-PT') +
            ' atribuídas, ' + result.roomOptimization.unassignedCount.toLocaleString('pt-PT') +
            ' por atribuir.';
        }

        if (result.roomOptimizationError) {
          message += ' A alocação automática de salas não foi concluída: ' +
            result.roomOptimizationError;
        }

        setFeedback(message);
      } catch (error) {
        setIsError(true);
        setFeedback(
          error instanceof Error
            ? error.message
            : 'Não foi possível otimizar o período do grupo.',
        );
      }
    });
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={handleRepair}
        disabled={isPending}
        className="rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white transition hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60"
      >
        {isPending ? 'A procurar melhor período…' : 'Otimizar período do grupo B'}
      </button>
      {feedback && (
        <p
          role="status"
          aria-live="polite"
          className={'max-w-xl text-xs ' + (isError ? 'text-rose-700' : 'text-slate-600')}
        >
          {feedback}
        </p>
      )}
    </div>
  );
}
