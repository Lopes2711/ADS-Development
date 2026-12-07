'use client';

import { useState, useTransition } from 'react';
import { updateMaxConsecutiveDurationAction } from '@/app/actions/rules';

interface RuleParameterEditorProps {
  ruleId: string;
  initialMinutes: number;
}

export function RuleParameterEditor({
  ruleId,
  initialMinutes,
}: RuleParameterEditorProps) {
  const [minutes, setMinutes] = useState(String(initialMinutes));
  const [savedMinutes, setSavedMinutes] = useState(initialMinutes);
  const [message, setMessage] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);
  const [isPending, startTransition] = useTransition();

  const handleSave = () => {
    const value = Number(minutes);
    setMessage(null);
    setIsError(false);

    if (!Number.isInteger(value) || value < 60 || value > 480 || value % 15 !== 0) {
      setIsError(true);
      setMessage('Usa um valor entre 60 e 480 minutos, em intervalos de 15 minutos.');
      return;
    }

    startTransition(async () => {
      try {
        await updateMaxConsecutiveDurationAction(ruleId, value);
        setSavedMinutes(value);
        setMessage('Limite atualizado e horários reavaliados.');
      } catch (error) {
        setIsError(true);
        setMessage(error instanceof Error ? error.message : 'Não foi possível atualizar o limite.');
      }
    });
  };

  const hasChanges = Number(minutes) !== savedMinutes;

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
      <label htmlFor={'max-duration-' + ruleId} className="block text-xs font-semibold text-slate-700">
        Duração máxima consecutiva
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={'max-duration-' + ruleId}
          type="number"
          min={60}
          max={480}
          step={15}
          value={minutes}
          onChange={(event) => setMinutes(event.target.value)}
          className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900"
        />
        <span className="text-xs text-slate-500">minutos</span>
        <button
          type="button"
          onClick={handleSave}
          disabled={isPending || !hasChanges}
          className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isPending ? 'A guardar…' : 'Guardar e reavaliar'}
        </button>
      </div>
      <p className="text-[11px] text-slate-500">
        Intervalo permitido: 1–8 horas, em incrementos de 15 minutos. O valor inicial é 180 minutos.
      </p>
      {message && (
        <p
          role="status"
          aria-live="polite"
          className={'text-xs ' + (isError ? 'text-rose-700' : 'text-emerald-700')}
        >
          {message}
        </p>
      )}
    </div>
  );
}
