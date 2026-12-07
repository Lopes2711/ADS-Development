'use client';

import { useMemo, useState, useTransition, type FormEvent } from 'react';
import {
  assignProfessorToShiftAction,
  createProfessorAction,
} from '@/app/actions/professors';

interface ProfessorOption {
  id: string;
  name: string;
  email: string;
}

interface ShiftOption {
  id: string;
  label: string;
  totalLessons: number;
  unassignedLessons: number;
}

interface ProfessorManagerProps {
  initialProfessors: ProfessorOption[];
  shifts: ShiftOption[];
}

export function ProfessorManager({
  initialProfessors,
  shifts,
}: ProfessorManagerProps) {
  const [professors, setProfessors] = useState(initialProfessors);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [selectedShiftId, setSelectedShiftId] = useState(shifts[0]?.id ?? '');
  const [selectedProfessorId, setSelectedProfessorId] = useState(
    initialProfessors[0]?.id ?? '',
  );
  const [shiftSearch, setShiftSearch] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);
  const [isPending, startTransition] = useTransition();

  const filteredShifts = useMemo(() => {
    const query = shiftSearch.trim().toLocaleLowerCase();
    const filtered = query
      ? shifts.filter((shift) => shift.label.toLocaleLowerCase().includes(query))
      : shifts;
    return filtered.slice(0, 100);
  }, [shifts, shiftSearch]);

  const handleCreateProfessor = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFeedback(null);
    setIsError(false);

    startTransition(async () => {
      try {
        const professor = await createProfessorAction(newName, newEmail);
        setProfessors((current) =>
          [...current, professor].sort((a, b) => a.name.localeCompare(b.name, 'pt')),
        );
        setSelectedProfessorId(professor.id);
        setNewName('');
        setNewEmail('');
        setFeedback('Docente ' + professor.name + ' criado.');
      } catch (error) {
        setIsError(true);
        setFeedback(error instanceof Error ? error.message : 'Não foi possível criar o docente.');
      }
    });
  };

  const handleAssignProfessor = () => {
    if (!selectedShiftId || !selectedProfessorId) return;
    setFeedback(null);
    setIsError(false);

    startTransition(async () => {
      try {
        const result = await assignProfessorToShiftAction(
          selectedShiftId,
          selectedProfessorId,
        );
        const shift = shifts.find((item) => item.id === selectedShiftId);
        const professor = professors.find((item) => item.id === selectedProfessorId);
        setFeedback(
          (professor?.name ?? 'Docente') + ' associado a ' +
            (shift?.label ?? 'turno') + ': ' +
            result.updatedLessons.toLocaleString('pt-PT') + ' ocorrência(s) atualizadas.',
        );
      } catch (error) {
        setIsError(true);
        setFeedback(error instanceof Error ? error.message : 'Não foi possível associar o docente.');
      }
    });
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div>
        <h3 className="font-semibold text-slate-900">Gerir docentes e associações</h3>
        <p className="text-xs text-slate-500 mt-1">
          O CSV de exemplo não inclui docentes. Cria os registos em falta e associa cada docente
          às ocorrências do seu turno antes de simular alterações individuais.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form onSubmit={handleCreateProfessor} className="space-y-3">
          <h4 className="text-sm font-semibold text-slate-800">1. Registar docente</h4>
          <div className="space-y-1">
            <label htmlFor="new-professor-name" className="text-xs font-medium text-slate-600">
              Nome
            </label>
            <input
              id="new-professor-name"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              required
              minLength={3}
              maxLength={120}
              placeholder="Nome do docente"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 p-2.5 text-sm text-slate-900"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="new-professor-email" className="text-xs font-medium text-slate-600">
              Email
            </label>
            <input
              id="new-professor-email"
              type="email"
              value={newEmail}
              onChange={(event) => setNewEmail(event.target.value)}
              required
              maxLength={254}
              placeholder="nome@iscte-iul.pt"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 p-2.5 text-sm text-slate-900"
            />
          </div>
          <button
            type="submit"
            disabled={isPending}
            className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-50"
          >
            {isPending ? 'A guardar…' : 'Criar docente'}
          </button>
        </form>

        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-slate-800">2. Associar docente a um turno</h4>
          <div className="space-y-1">
            <label htmlFor="professor-shift-search" className="text-xs font-medium text-slate-600">
              Procurar turno
            </label>
            <input
              id="professor-shift-search"
              value={shiftSearch}
              onChange={(event) => setShiftSearch(event.target.value)}
              placeholder="Código da UC ou turno"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 p-2.5 text-sm text-slate-900"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="professor-shift" className="text-xs font-medium text-slate-600">
              Turno com aulas ainda sem docente
            </label>
            <select
              id="professor-shift"
              value={selectedShiftId}
              onChange={(event) => setSelectedShiftId(event.target.value)}
              disabled={filteredShifts.length === 0}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 p-2.5 text-sm text-slate-900 disabled:opacity-50"
            >
              {filteredShifts.map((shift) => (
                <option key={shift.id} value={shift.id}>
                  {shift.label} — {shift.unassignedLessons}/{shift.totalLessons} sem docente
                </option>
              ))}
            </select>
            {filteredShifts.length === 0 && (
              <p className="text-xs text-slate-500">Não foram encontrados turnos com esse texto.</p>
            )}
            {filteredShifts.length === 100 && (
              <p className="text-[11px] text-slate-400">
                A mostrar os primeiros 100. Refina a pesquisa para localizar outro turno.
              </p>
            )}
          </div>
          <div className="space-y-1">
            <label htmlFor="professor-to-assign" className="text-xs font-medium text-slate-600">
              Docente
            </label>
            <select
              id="professor-to-assign"
              value={selectedProfessorId}
              onChange={(event) => setSelectedProfessorId(event.target.value)}
              disabled={professors.length === 0}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 p-2.5 text-sm text-slate-900 disabled:opacity-50"
            >
              <option value="">Seleciona um docente…</option>
              {professors.map((professor) => (
                <option key={professor.id} value={professor.id}>
                  {professor.name} ({professor.email})
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={handleAssignProfessor}
            disabled={isPending || !selectedShiftId || !selectedProfessorId}
            className="rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {isPending ? 'A associar…' : 'Associar às aulas ainda sem docente'}
          </button>
        </div>
      </div>

      {feedback && (
        <p
          role="status"
          aria-live="polite"
          className={'rounded-lg border p-3 text-xs ' +
            (isError
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-slate-200 bg-slate-50 text-slate-700')}
        >
          {feedback}
        </p>
      )}
    </section>
  );
}
