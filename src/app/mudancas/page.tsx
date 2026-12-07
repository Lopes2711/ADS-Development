import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { AdHocSimulator } from '@/components/AdHocSimulator';
import { ScenarioRepairButton } from '@/components/ScenarioRepairButton';
import { RoomOptimizationButton } from '@/components/RoomOptimizationButton';
import { ProfessorManager } from '@/components/ProfessorManager';
import { PageHeader } from '@/components/PageHeader';

// @next-codemod-ignore
export const instant = false;

export default async function MudancasPage() {
  const mainSchedule = await prisma.schedule.findFirst({
    where: { isMain: true },
    orderBy: { createdAt: 'asc' },
  });

  if (!mainSchedule) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-slate-900">Mudanças Ad-hoc &amp; Impacto</h1>
        <p className="text-sm text-slate-500">Ainda não existe um horário principal para simular alterações.</p>
        <Link href="/importar" className="text-sm text-blue-600 hover:underline">Carregar dados</Link>
      </div>
    );
  }

  const [shifts, professors, scenarios, violationGroups] = await Promise.all([
    prisma.shift.findMany({
      where: { lessons: { some: { scheduleId: mainSchedule.id } } },
      include: {
        course: true,
        lessons: {
          where: { scheduleId: mainSchedule.id },
          select: { professorId: true },
        },
      },
      orderBy: [{ enrolledStudents: 'desc' }, { name: 'asc' }],
    }),
    prisma.professor.findMany({
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
    }),
    prisma.schedule.findMany({
      where: { parentScheduleId: mainSchedule.id },
      include: {
        _count: { select: { lessons: true, violations: true } },
        violations: {
          take: 50,
          include: {
            lesson: {
              include: { shift: { include: { course: true } }, professor: true },
            },
            relatedLesson: { include: { shift: { include: { course: true } } } },
          },
          orderBy: { severity: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
    prisma.violation.groupBy({
      by: ['scheduleId', 'severity'],
      _count: { _all: true },
    }),
  ]);

  const scenarioIds = scenarios.map((scenario) => scenario.id);
  const splitGroupShifts = scenarioIds.length > 0
    ? await prisma.shift.findMany({
        where: {
          parentShiftId: { not: null },
          name: { endsWith: '-B' },
          lessons: { some: { scheduleId: { in: scenarioIds } } },
        },
        include: {
          lessons: {
            where: { scheduleId: { in: scenarioIds } },
            select: { scheduleId: true },
          },
        },
        orderBy: { name: 'asc' },
      })
    : [];

  const splitTargetsByScenario = new Map<string, { id: string; name: string }[]>();
  for (const shift of splitGroupShifts) {
    for (const lesson of shift.lessons) {
      const current = splitTargetsByScenario.get(lesson.scheduleId) ?? [];
      current.push({ id: shift.id, name: shift.name });
      splitTargetsByScenario.set(lesson.scheduleId, current);
    }
  }

  const violationCounts = new Map<string, { errors: number; warnings: number }>();
  for (const group of violationGroups) {
    const current = violationCounts.get(group.scheduleId) ?? { errors: 0, warnings: 0 };
    if (group.severity === 'ERRO') current.errors = group._count._all;
    if (group.severity === 'AVISO') current.warnings = group._count._all;
    violationCounts.set(group.scheduleId, current);
  }
  const baselineCounts = violationCounts.get(mainSchedule.id) ?? { errors: 0, warnings: 0 };

  const simulatorShifts = shifts.map((shift) => ({
    id: shift.id,
    name: shift.name,
    enrolledStudents: shift.enrolledStudents,
    courseAcronym: shift.course.acronym,
    courseName: shift.course.name,
  }));

  const simulatorProfessors = professors.map((professor) => ({
    id: professor.id,
    name: professor.name,
    email: professor.email,
  }));

  const professorManagerShifts = shifts
    .map((shift) => {
      const unassignedLessons = shift.lessons.filter((lesson) => lesson.professorId === null).length;
      return {
        id: shift.id,
        label: shift.course.acronym + ' — ' + shift.name,
        totalLessons: shift.lessons.length,
        unassignedLessons,
      };
    })
    .filter((shift) => shift.unassignedLessons > 0);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Simulações"
        description="Testa alterações ao horário e compara o resultado com a versão oficial. As simulações não alteram o horário original."
      />
      <p className="-mt-3 mb-5 text-xs text-slate-500">Horário base: {mainSchedule.name}</p>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900">Criar uma simulação</h2>
        <AdHocSimulator
          shifts={simulatorShifts}
          professors={simulatorProfessors}
        />
        {professors.length === 0 && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            Não existem docentes associados a aulas deste horário. O CSV de exemplo não contém
            essa informação; para testar alterações de docente com conflitos reais, é necessário
            importar ou associar docentes às aulas primeiro.
          </p>
        )}
      </section>

      <details className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <summary className="cursor-pointer list-none px-4 py-3.5 text-sm font-medium text-slate-800 hover:bg-slate-50">
          Associar docentes às aulas <span className="ml-1 text-slate-500">({professors.length} docentes)</span>
        </summary>
        <div className="border-t border-slate-200 p-4">
          <p className="mb-3 text-xs leading-5 text-slate-500">
            O ficheiro CSV não inclui docentes. Regista-os aqui e associa-os aos turnos antes de simular alterações de docente.
          </p>
          <ProfessorManager
            initialProfessors={simulatorProfessors}
            shifts={professorManagerShifts}
          />
        </div>
      </details>

      <section id="cenarios" className="space-y-3 scroll-mt-6">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Cenários simulados</h2>
            <p className="text-xs text-slate-500">
              Cada cenário é uma cópia independente do horário base; as alterações não são aplicadas ao horário oficial.
            </p>
          </div>
        </div>
        {scenarios.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-5 text-sm text-slate-500">
            Ainda não foram criadas simulações.
          </div>
        ) : (
          <div className="space-y-4">
            {scenarios.map((scenario) => {
              const repairableRules = new Set([
                'PROFESSOR_OVERLAP',
                'CLASS_OVERLAP',
                'SHIFT_OVERLAP',
                'ROOM_OVERLAP',
              ]);
              const repairTargets = new Map<string, string>();
              if (scenario.scenarioType === 'CHANGE_PROFESSOR') {
                for (const violation of scenario.violations) {
                  if (!violation.ruleCode || !repairableRules.has(violation.ruleCode)) continue;
                  repairTargets.set(
                    violation.lesson.id,
                    violation.lesson.shift.course.acronym + ' (' + violation.lesson.shift.name + ')',
                  );
                  // A aula principal é a ocorrência que vamos mover. Ao escolher
                  // sempre esta, a outra aula permanece no conjunto fixo do solver,
                  // que tem contexto suficiente para validar o conflito original.
                }
              }

              const counts = violationCounts.get(scenario.id) ?? { errors: 0, warnings: 0 };
              const errorDelta = counts.errors - baselineCounts.errors;
              const warningDelta = counts.warnings - baselineCounts.warnings;
              const typeLabel = scenario.scenarioType === 'SPLIT_SHIFT'
                ? 'Desdobramento de turno'
                : scenario.scenarioType === 'CHANGE_PROFESSOR'
                  ? 'Mudança de docente'
                  : 'Cenário';
              return (
                <article key={scenario.id} className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                  <div className="flex flex-wrap justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-slate-900">{scenario.name}</h3>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-700">{typeLabel}</span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        Criado em {scenario.createdAt.toLocaleString('pt-PT')} · {scenario._count.lessons.toLocaleString('pt-PT')} aulas
                      </p>
                      {scenario.description && <p className="text-sm text-slate-600 mt-2">{scenario.description}</p>}
                    </div>
                    <div className="flex flex-col items-end gap-1 text-xs font-semibold">
                      <div className="flex gap-2">
                        <span className="rounded bg-rose-50 text-rose-700 px-2 py-1">{counts.errors.toLocaleString('pt-PT')} erros</span>
                        <span className="rounded bg-amber-50 text-amber-800 px-2 py-1">{counts.warnings.toLocaleString('pt-PT')} avisos</span>
                      </div>
                      <span className="text-[11px] font-normal text-slate-500">
                        vs. oficial: {errorDelta > 0 ? '+' : ''}{errorDelta} erros · {warningDelta > 0 ? '+' : ''}{warningDelta} avisos
                      </span>
                    </div>
                  </div>
                  <details className="border-t border-slate-100 pt-3">
                    <summary className="cursor-pointer text-xs font-medium text-blue-700 hover:text-blue-900">
                      Ver opções de resolução e impacto
                    </summary>
                    <div className="mt-3 space-y-4">
                  {scenario.scenarioType === 'SPLIT_SHIFT' && (
                    <div className="border-t border-slate-100 pt-3 space-y-3">
                      <div>
                        <p className="text-xs font-semibold text-slate-700">Resolver o desdobramento</p>
                        <p className="text-xs text-slate-500 mt-1">
                          O solver procura o menor desfasamento comum para todas as aulas do grupo B,
                          respeitando conflitos e limites diários. Depois tenta atribuir salas ao cenário.
                        </p>
                      </div>
                      {(splitTargetsByScenario.get(scenario.id) ?? []).map((target) => (
                        <ScenarioRepairButton
                          key={target.id}
                          scheduleId={scenario.id}
                          shiftId={target.id}
                          shiftName={target.name}
                        />
                      ))}
                      <RoomOptimizationButton scheduleId={scenario.id} />
                    </div>
                  )}
                  {scenario.scenarioType === 'CHANGE_PROFESSOR' && repairTargets.size > 0 && (
                    <div className="border-t border-slate-100 pt-3 space-y-3">
                      <div>
                        <p className="text-xs font-semibold text-slate-700">Resolver sobreposições</p>
                        <p className="text-xs text-slate-500 mt-1">
                          Escolhe uma das aulas envolvidas. O solver procura deslocá-la o mínimo possível
                          no próprio dia, sem alterar a hora das restantes aulas.
                        </p>
                      </div>
                      {[...repairTargets.entries()].map(([lessonId, label]) => (
                        <ScenarioRepairButton
                          key={lessonId}
                          scheduleId={scenario.id}
                          lessonId={lessonId}
                          shiftName={label}
                        />
                      ))}
                      <RoomOptimizationButton scheduleId={scenario.id} />
                    </div>
                  )}
                  {scenario._count.violations === 0 ? (
                    <p className="text-sm text-emerald-700">Não foram detetadas violações neste cenário.</p>
                  ) : (
                    <div className="border-t border-slate-100 pt-3 space-y-2">
                      <p className="text-xs font-semibold text-slate-700">
                        Impacto detetado — a mostrar {scenario.violations.length} de {scenario._count.violations.toLocaleString('pt-PT')} violações
                      </p>
                      {scenario.violations.map((violation) => (
                        <div key={violation.id} className="text-xs flex flex-wrap items-start gap-2">
                          <span className={violation.severity === 'ERRO' ? 'font-bold text-rose-700' : 'font-bold text-amber-700'}>{violation.severity}</span>
                          <span className="font-mono text-slate-500">{violation.ruleCode}</span>
                          <span className="text-slate-700">{violation.description}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                  </details>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
