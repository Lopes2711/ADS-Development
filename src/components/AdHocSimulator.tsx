'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import {
  changeProfessorAction,
  getLessonsForShiftAction,
  previewProfessorConflictAction,
  splitShiftAction,
} from '@/app/actions';

interface ShiftItem {
  id: string;
  name: string;
  enrolledStudents: number;
  courseAcronym: string;
  courseName: string;
}

interface ProfessorItem {
  id: string;
  name: string;
  email: string;
}

interface LessonItem {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  courseAcronym: string;
  shiftName: string;
  currentProfessorId: string | null;
  currentProfessorName: string | null;
}

interface ConflictItem {
  courseAcronym: string;
  shiftName: string;
  startTime: string;
  endTime: string;
}

interface AdHocSimulatorProps {
  shifts: ShiftItem[];
  professors: ProfessorItem[];
}

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString('pt-PT', {
    timeZone: 'UTC',
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

export function AdHocSimulator({ shifts, professors }: AdHocSimulatorProps) {
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'split' | 'professor'>('split');
  const [shiftSearch, setShiftSearch] = useState('');
  const [selectedShiftId, setSelectedShiftId] = useState<string>(shifts[0]?.id || '');
  const [selectedLessonId, setSelectedLessonId] = useState('');
  const [selectedProfId, setSelectedProfId] = useState('');
  const [lessonsForShift, setLessonsForShift] = useState<LessonItem[]>([]);
  const [loadedShiftId, setLoadedShiftId] = useState<string | null>(null);
  const [lessonLoadError, setLessonLoadError] = useState<{ shiftId: string; message: string } | null>(null);
  const [conflictResult, setConflictResult] = useState<{ key: string; conflicts: ConflictItem[] } | null>(null);
  const [previewError, setPreviewError] = useState<{ key: string; message: string } | null>(null);

  const selectedShift = shifts.find((shift) => shift.id === selectedShiftId);
  const selectedLesson = lessonsForShift.find((lesson) => lesson.id === selectedLessonId);
  const targetProfessor = professors.find((professor) => professor.id === selectedProfId);

  const filteredShifts = useMemo(() => {
    const query = shiftSearch.trim().toLocaleLowerCase();
    const matching = query
      ? shifts.filter((shift) =>
          (shift.courseAcronym + ' ' + shift.courseName + ' ' + shift.name)
            .toLocaleLowerCase()
            .includes(query),
        )
      : shifts;
    return matching.slice(0, 100);
  }, [shifts, shiftSearch]);

  useEffect(() => {
    if (activeTab !== 'professor' || !selectedShiftId) return;

    let cancelled = false;

    getLessonsForShiftAction(selectedShiftId)
      .then((result) => {
        if (cancelled) return;
        setLessonsForShift(result);
        setSelectedLessonId(result[0]?.id ?? '');
        setSelectedProfId(result[0]?.currentProfessorId ?? '');
        setLessonLoadError(null);
        setLoadedShiftId(selectedShiftId);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLessonLoadError({
          shiftId: selectedShiftId,
          message: error instanceof Error
            ? error.message
            : 'Não foi possível carregar as aulas deste turno.',
        });
        setLoadedShiftId(selectedShiftId);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab, selectedShiftId]);

  const conflictKey = activeTab === 'professor' && selectedLessonId && selectedProfId
    ? selectedLessonId + ':' + selectedProfId
    : '';

  useEffect(() => {
    if (!conflictKey) return;

    let cancelled = false;
    const [lessonId, professorId] = conflictKey.split(':');

    previewProfessorConflictAction(lessonId, professorId)
      .then((result) => {
        if (!cancelled) {
          setConflictResult({ key: conflictKey, conflicts: result.conflicts });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setPreviewError({
            key: conflictKey,
            message: error instanceof Error
              ? error.message
              : 'Não foi possível avaliar as sobreposições.',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [conflictKey]);

  const isLoadingLessons = activeTab === 'professor' && loadedShiftId !== selectedShiftId;
  const currentLessonLoadError = lessonLoadError?.shiftId === selectedShiftId
    ? lessonLoadError.message
    : null;
  const isCheckingConflicts = Boolean(
    conflictKey &&
    conflictResult?.key !== conflictKey &&
    previewError?.key !== conflictKey,
  );
  const currentPreviewError = previewError?.key === conflictKey
    ? previewError.message
    : null;
  const currentConflicts = conflictResult?.key === conflictKey
    ? conflictResult.conflicts
    : null;

  const handleSplitShift = () => {
    if (!selectedShiftId) return;
    setFeedback(null);
    startTransition(async () => {
      try {
        const scenarioId = await splitShiftAction(selectedShiftId);
        setFeedback(
          'Simulação criada (' + scenarioId.slice(0, 8) +
            '). O horário oficial não foi alterado. Consulta o impacto na secção de cenários.',
        );
      } catch (error) {
        setFeedback(error instanceof Error ? error.message : 'Não foi possível criar a simulação.');
      }
    });
  };

  const handleChangeProfessor = () => {
    if (!selectedLessonId || !selectedProfId) return;
    setFeedback(null);
    startTransition(async () => {
      try {
        const scenarioId = await changeProfessorAction(selectedLessonId, selectedProfId);
        setFeedback(
          'Simulação criada (' + scenarioId.slice(0, 8) +
            '). O horário oficial não foi alterado. Consulta o impacto na secção de cenários.',
        );
      } catch (error) {
        setFeedback(error instanceof Error ? error.message : 'Não foi possível criar a simulação.');
      }
    });
  };

  const handleShiftChange = (shiftId: string) => {
    setSelectedShiftId(shiftId);
    setSelectedLessonId('');
    setSelectedProfId('');
    setFeedback(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex border-b border-slate-200 gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('split')}
          aria-pressed={activeTab === 'split'}
          className={'py-3 px-4 font-semibold text-sm border-b-2 transition cursor-pointer flex items-center gap-2 ' +
            (activeTab === 'split'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-800')}
        >
          <span>✂️</span>
          <span>Desdobramento de Turma / Turno</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('professor')}
          aria-pressed={activeTab === 'professor'}
          className={'py-3 px-4 font-semibold text-sm border-b-2 transition cursor-pointer flex items-center gap-2 ' +
            (activeTab === 'professor'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-800')}
        >
          <span>👨‍🏫</span>
          <span>Mudança de Docente</span>
        </button>
      </div>

      {activeTab === 'split' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
            <div>
              <h3 className="font-bold text-slate-900 text-base">1. Selecionar turno</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                O desdobramento divide o número de inscritos em dois grupos semelhantes.
                A disponibilidade de docentes, salas e novos períodos tem de ser validada depois.
              </p>
            </div>

            <div className="space-y-2">
              <label htmlFor="split-shift-search" className="text-xs font-semibold text-slate-700 block">
                Procurar unidade curricular ou turno
              </label>
              <input
                id="split-shift-search"
                value={shiftSearch}
                onChange={(event) => setShiftSearch(event.target.value)}
                placeholder="Ex.: ADS, 01789TP01…"
                className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-900"
              />
              <label htmlFor="split-shift" className="text-xs font-semibold text-slate-700 block">
                Turno para desdobrar
              </label>
              <select
                id="split-shift"
                value={selectedShiftId}
                onChange={(event) => handleShiftChange(event.target.value)}
                className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-900"
              >
                {filteredShifts.map((shift) => (
                  <option key={shift.id} value={shift.id}>
                    {shift.courseAcronym} • {shift.name} ({shift.enrolledStudents} alunos)
                  </option>
                ))}
              </select>
              {filteredShifts.length === 0 && (
                <p className="text-xs text-slate-500">Não foram encontrados turnos com esse texto.</p>
              )}
              {filteredShifts.length === 100 && (
                <p className="text-[11px] text-slate-400">A mostrar os primeiros 100 resultados. Refina a pesquisa para encontrar outro turno.</p>
              )}
            </div>

            {selectedShift && (
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-xs">
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">Unidade curricular</span>
                  <span className="font-semibold text-slate-800 text-right">
                    {selectedShift.courseName} ({selectedShift.courseAcronym})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Alunos inscritos</span>
                  <span className="font-bold text-slate-800">{selectedShift.enrolledStudents}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Grupo A</span>
                  <span className="font-medium text-slate-800">
                    {Math.ceil(selectedShift.enrolledStudents / 2)} alunos
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Grupo B</span>
                  <span className="font-medium text-slate-800">
                    {Math.floor(selectedShift.enrolledStudents / 2)} alunos
                  </span>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleSplitShift}
              disabled={isPending || !selectedShift}
              className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm transition cursor-pointer disabled:opacity-50"
            >
              {isPending ? 'A criar simulação…' : 'Criar simulação de desdobramento'}
            </button>
          </div>

          <div className="bg-slate-900 text-white p-6 rounded-xl border border-slate-700 space-y-4">
            <h3 className="font-bold text-base text-white">O que é avaliado?</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              A simulação duplica as aulas do turno em dois grupos, mantendo inicialmente
              o mesmo horário. O motor de regras volta a validar o cenário completo.
            </p>
            {selectedShift ? (
              <div className="space-y-3 text-xs">
                <div className="p-3 rounded-lg bg-slate-800 border border-slate-700">
                  <span className="font-semibold text-slate-100">Alteração proposta</span>
                  <p className="text-slate-300 mt-1">
                    {selectedShift.name}: {selectedShift.enrolledStudents} alunos passam a
                    ser representados por dois grupos de{' '}
                    {Math.ceil(selectedShift.enrolledStudents / 2)} e{' '}
                    {Math.floor(selectedShift.enrolledStudents / 2)} alunos.
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-800 border border-slate-700">
                  <span className="font-semibold text-amber-300">Pontos que precisam de validação</span>
                  <ul className="list-disc pl-4 mt-1 text-slate-300 space-y-1">
                    <li>Conflitos com o docente atual se ambos os grupos mantiverem o mesmo professor.</li>
                    <li>Disponibilidade de duas salas compatíveis no intervalo selecionado.</li>
                    <li>Necessidade de encontrar outro período para um dos grupos.</li>
                  </ul>
                </div>
                <p className="text-[11px] text-slate-400">
                  O sistema não assume que existem salas livres nem que a divisão resolve
                  automaticamente as restrições de capacidade.
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-400">Não existem turnos para desdobrar neste horário.</p>
            )}
          </div>
        </div>
      )}

      {activeTab === 'professor' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
            <div>
              <h3 className="font-bold text-slate-900 text-base">1. Selecionar aula e novo docente</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                As aulas são carregadas apenas para o turno selecionado.
              </p>
            </div>

            {shifts.length === 0 ? (
              <p className="text-sm text-slate-500">Não existem turnos no horário oficial.</p>
            ) : (
              <>
                <div className="space-y-2">
                  <label htmlFor="professor-shift" className="text-xs font-semibold text-slate-700 block">
                    Turno da aula
                  </label>
                  <select
                    id="professor-shift"
                    value={selectedShiftId}
                    onChange={(event) => handleShiftChange(event.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-900"
                  >
                    {shifts.map((shift) => (
                      <option key={shift.id} value={shift.id}>
                        {shift.courseAcronym} • {shift.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label htmlFor="professor-lesson" className="text-xs font-semibold text-slate-700 block">
                    Aula a modificar
                  </label>
                  <select
                    id="professor-lesson"
                    value={selectedLessonId}
                    onChange={(event) => {
                      setSelectedLessonId(event.target.value);
                      const lesson = lessonsForShift.find((item) => item.id === event.target.value);
                      setSelectedProfId(lesson?.currentProfessorId ?? '');
                    }}
                    disabled={isLoadingLessons || lessonsForShift.length === 0}
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-900 disabled:opacity-50"
                  >
                    {lessonsForShift.map((lesson) => (
                      <option key={lesson.id} value={lesson.id}>
                        {formatDateTime(lesson.startTime)}–{new Date(lesson.endTime).toLocaleTimeString('pt-PT', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' })}
                        {' · '}
                        {lesson.currentProfessorName ?? 'Docente não atribuído'}
                      </option>
                    ))}
                  </select>
                  {isLoadingLessons && <p className="text-xs text-slate-500">A carregar aulas…</p>}
                  {currentLessonLoadError && (
                    <p className="text-xs text-rose-700">{currentLessonLoadError}</p>
                  )}
                  {!isLoadingLessons && lessonsForShift.length === 0 && (
                    <p className="text-xs text-slate-500">Não existem aulas neste turno.</p>
                  )}
                </div>

                <div className="space-y-2">
                  <label htmlFor="new-professor" className="text-xs font-semibold text-slate-700 block">
                    Novo docente
                  </label>
                  <select
                    id="new-professor"
                    value={selectedProfId}
                    onChange={(event) => setSelectedProfId(event.target.value)}
                    disabled={professors.length === 0}
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-900 disabled:opacity-50"
                  >
                    <option value="">Selecione um docente…</option>
                    {professors.map((professor) => (
                      <option key={professor.id} value={professor.id}>
                        {professor.name} ({professor.email})
                      </option>
                    ))}
                  </select>
                  {professors.length === 0 && (
                    <p className="text-xs text-amber-700">
                      Este horário não tem docentes associados às aulas. A origem CSV não contém essa informação.
                    </p>
                  )}
                </div>
              </>
            )}

            <button
              type="button"
              onClick={handleChangeProfessor}
              disabled={isPending || !selectedLessonId || !selectedProfId || professors.length === 0}
              className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm transition cursor-pointer disabled:opacity-50"
            >
              {isPending ? 'A criar simulação…' : 'Simular mudança de docente'}
            </button>
          </div>

          <div className="bg-slate-900 text-white p-6 rounded-xl border border-slate-700 space-y-4">
            <h3 className="font-bold text-base text-white">2. Impacto sobre o docente</h3>
            <p className="text-xs text-slate-300">
              A pré-avaliação consulta as aulas simultâneas já atribuídas ao docente selecionado.
              A simulação completa volta a executar todas as regras sobre a cópia do horário.
            </p>

            {isCheckingConflicts ? (
              <div className="p-4 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-300">
                A verificar sobreposições…
              </div>
            ) : currentPreviewError ? (
              <div className="p-4 rounded-lg bg-rose-950/60 border border-rose-800 text-xs text-rose-200">
                {currentPreviewError}
              </div>
            ) : !selectedProfId || !selectedLesson ? (
              <div className="p-4 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-400">
                Seleciona uma aula e um docente para consultar o impacto.
              </div>
            ) : currentConflicts && currentConflicts.length > 0 ? (
              <div className="p-4 rounded-lg bg-rose-950/60 border border-rose-800 space-y-2">
                <p className="text-sm font-bold text-rose-300">
                  {currentConflicts.length} sobreposição(ões) detetada(s)
                </p>
                {currentConflicts.map((conflict, index) => (
                  <div key={index} className="text-xs text-rose-100">
                    {conflict.courseAcronym} ({conflict.shiftName}) — {formatDateTime(conflict.startTime)}
                    {'–'}
                    {new Date(conflict.endTime).toLocaleTimeString('pt-PT', {
                      timeZone: 'UTC',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                ))}
              </div>
            ) : currentConflicts && targetProfessor ? (
              <div className="p-4 rounded-lg bg-emerald-950/60 border border-emerald-800/80 space-y-1">
                <p className="text-sm font-bold text-emerald-300">Sem sobreposições existentes</p>
                <p className="text-xs text-emerald-100">
                  Não foram encontradas outras aulas simultâneas atribuídas a {targetProfessor.name}.
                </p>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900"
        >
          {feedback}
          <a href="#cenarios" className="ml-2 font-semibold underline">Ver cenários</a>
        </div>
      )}
    </div>
  );
}
