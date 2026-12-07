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
        <Link href="/importar" className="text-sm text-blue-600 hover:underline">Carregar dados</Link>
      </div>
    );
  }

  const [shifts, professors, scenarios] = await Promise.all([
    prisma.shift.findMany({
      where: { lessons: { some: { scheduleId: mainSchedule.id } } },
      include: { course: true },
      orderBy: [{ enrolledStudents: 'desc' }, { name: 'asc' }],
    }),
    prisma.professor.findMany({
      where: { lessons: { some: { scheduleId: mainSchedule.id } } },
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
  ]);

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

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Mudanças Ad-hoc &amp; Impacto</h1>
          <p className="text-slate-500 text-sm mt-1">
            Requisito 8 — Simular alterações e avaliar o respetivo impacto sem modificar o horário oficial
          </p>
          <p className="text-xs text-slate-400 mt-1">Horário base: {mainSchedule.name}</p>
        </div>
        <Link href="/" className="text-sm text-blue-600 hover:underline">&larr; Voltar ao Início</Link>
      </div>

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
                      <p className="text-xs text-slate-500 mt-1">
                        Criado em {scenario.createdAt.toLocaleString('pt-PT')} · {scenario._count.lessons.toLocaleString('pt-PT')} aulas
                      </p>
                      {scenario.description && <p className="text-sm text-slate-600 mt-2">{scenario.description}</p>}
                    </div>
                    <div className="flex gap-2 text-xs font-semibold">
                      <span className="rounded bg-rose-50 text-rose-700 px-2 py-1">{scenario._count.violations.toLocaleString('pt-PT')} erros/avisos</span>
                    </div>
                  </div>
                  {scenario._count.violations === 0 ? (
                    <p className="text-sm text-emerald-700">Não foram detetadas violações neste cenário.</p>
                  ) : (
                    <div className="border-t border-slate-100 pt-3 space-y-2">
                      <p className="text-xs font-semibold text-slate-700">
                        Impacto detetado — a mostrar {scenario.violations.length} de {scenario._count.violations.toLocaleString('pt-PT')} violações
                        ({errors} erros, {warnings} avisos nesta amostra)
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
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
