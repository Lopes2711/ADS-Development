import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { AdHocSimulator } from '@/components/AdHocSimulator';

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
        <Link href="/importar" className="text-sm text-blue-600 hover:underline">Carregar dados de demonstração</Link>
      </div>
    );
  }

  const [shifts, professors, lessons, scenarios] = await Promise.all([
    prisma.shift.findMany({
      where: { lessons: { some: { scheduleId: mainSchedule.id } } },
      include: { course: true, lessons: { where: { scheduleId: mainSchedule.id } } },
      orderBy: { enrolledStudents: 'desc' },
    }),
    prisma.professor.findMany({
      include: {
        lessons: {
          where: { scheduleId: mainSchedule.id },
          include: { shift: { include: { course: true } } },
          orderBy: { startTime: 'asc' },
        },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.lesson.findMany({
      where: { scheduleId: mainSchedule.id },
      include: { shift: { include: { course: true } }, professor: true },
      orderBy: { startTime: 'asc' },
    }),
    prisma.schedule.findMany({
      where: { parentScheduleId: mainSchedule.id },
      include: {
        lessons: true,
        violations: {
          include: {
            lesson: { include: { shift: { include: { course: true } }, professor: true } },
            relatedLesson: { include: { shift: { include: { course: true } } } },
          },
          orderBy: { severity: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  const simulatorShifts = shifts.map((shift) => ({
    id: shift.id,
    name: shift.name,
    enrolledStudents: shift.enrolledStudents,
    roomTypeReq: shift.roomTypeReq,
    courseAcronym: shift.course.acronym,
    courseName: shift.course.name,
  }));
  const simulatorProfessors = professors.map((professor) => ({
    id: professor.id,
    name: professor.name,
    email: professor.email,
  }));
  const simulatorLessons = lessons.map((lesson) => ({
    id: lesson.id,
    date: lesson.date.toISOString(),
    startTime: lesson.startTime.toISOString(),
    endTime: lesson.endTime.toISOString(),
    courseAcronym: lesson.shift.course.acronym,
    shiftName: lesson.shift.name,
    enrolledStudents: lesson.shift.enrolledStudents,
    currentProfessorId: lesson.professorId,
    currentProfessorName: lesson.professor?.name ?? null,
  }));

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Mudanças Ad-hoc &amp; Impacto</h1>
          <p className="text-slate-500 text-sm mt-1">Requisito 8 — Simular alterações e avaliar o respetivo impacto sem modificar o horário oficial</p>
          <p className="text-xs text-slate-400 mt-1">Horário base: {mainSchedule.name}</p>
        </div>
        <Link href="/" className="text-sm text-blue-600 hover:underline">&larr; Voltar ao Início</Link>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900">Criar uma simulação</h2>
        <AdHocSimulator
          shifts={simulatorShifts}
          professors={simulatorProfessors}
          lessons={simulatorLessons}
        />
      </section>

      <section id="cenarios" className="space-y-3 scroll-mt-6">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Cenários simulados ({scenarios.length})</h2>
            <p className="text-xs text-slate-500">Cada cenário é uma cópia independente do horário base; as alterações não são aplicadas ao horário oficial.</p>
          </div>
        </div>
        {scenarios.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-5 text-sm text-slate-500">
            Ainda não foram criadas simulações.
          </div>
        ) : (
          <div className="space-y-4">
            {scenarios.map((scenario) => {
              const errors = scenario.violations.filter((violation) => violation.severity === 'ERRO').length;
              const warnings = scenario.violations.filter((violation) => violation.severity === 'AVISO').length;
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
                      <p className="text-xs text-slate-500 mt-1">Criado em {scenario.createdAt.toLocaleString('pt-PT')} · {scenario.lessons.length} aulas</p>
                      {scenario.description && <p className="text-sm text-slate-600 mt-2">{scenario.description}</p>}
                    </div>
                    <div className="flex gap-2 text-xs font-semibold">
                      <span className="rounded bg-rose-50 text-rose-700 px-2 py-1">{errors} erros</span>
                      <span className="rounded bg-amber-50 text-amber-800 px-2 py-1">{warnings} avisos</span>
                    </div>
                  </div>
                  {scenario.violations.length === 0 ? (
                    <p className="text-sm text-emerald-700">Não foram detetadas violações neste cenário.</p>
                  ) : (
                    <div className="border-t border-slate-100 pt-3 space-y-2">
                      <p className="text-xs font-semibold text-slate-700">Impacto detetado ({scenario.violations.length})</p>
                      {scenario.violations.map((violation) => (
                        <div key={violation.id} className="text-xs flex flex-wrap items-start gap-2">
                          <span className={violation.severity === 'ERRO' ? 'font-bold text-rose-700' : 'font-bold text-amber-700'}>{violation.severity}</span>
                          <span className="font-mono text-slate-500">{violation.ruleCode}</span>
                          <span className="text-slate-700">{violation.description}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900">Docentes no horário oficial ({professors.length})</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {professors.map((professor) => (
            <div key={professor.id} className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900 text-sm">{professor.name}</span>
                <span className="text-xs font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-700">{professor.lessons.length} aulas</span>
              </div>
              <p className="text-xs text-slate-500">{professor.email}</p>
              <div className="pt-2 border-t border-slate-100 text-xs text-slate-600 space-y-1">
                {professor.lessons.map((lesson) => (
                  <div key={lesson.id} className="flex justify-between gap-2">
                    <span>{lesson.shift.course.acronym} ({lesson.shift.name})</span>
                    <span className="text-slate-400">{lesson.startTime.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}