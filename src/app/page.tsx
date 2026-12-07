import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { PageHeader } from '@/components/PageHeader';

// @next-codemod-ignore
export const instant = false;

export default async function HomePage() {
  const mainSchedule = await prisma.schedule.findFirst({
    where: { isMain: true },
    orderBy: { createdAt: 'asc' },
  });

  const [lessonsCount, coursesCount, roomsCount, violationGroups] = await Promise.all([
    mainSchedule
      ? prisma.lesson.count({ where: { scheduleId: mainSchedule.id } })
      : Promise.resolve(0),
    prisma.course.count(),
    prisma.room.count(),
    mainSchedule
      ? prisma.violation.groupBy({
          by: ['severity'],
          where: { scheduleId: mainSchedule.id },
          _count: { _all: true },
        })
      : Promise.resolve([]),
  ]);

  const errors = violationGroups.find((group) => group.severity === 'ERRO')?._count._all ?? 0;
  const warnings = violationGroups.find((group) => group.severity === 'AVISO')?._count._all ?? 0;
  const totalProblems = errors + warnings;

  return (
    <div>
      <PageHeader
        title="Resumo"
        description="Acompanha o horário, identifica problemas e gere alterações sem modificar o horário oficial."
        action={
          <Link
            href="/importar"
            className="inline-flex items-center rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Importar horário
          </Link>
        }
      />

      {!mainSchedule ? (
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-slate-950">Ainda não existe um horário</h2>
          <p className="mt-1 text-sm text-slate-600">
            Importa o ficheiro do horário e o catálogo de salas para começares.
          </p>
          <Link
            href="/importar"
            className="mt-4 inline-flex rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
          >
            Importar dados
          </Link>
        </section>
      ) : (
        <div className="space-y-5">
          <section className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Horário oficial</p>
              <h2 className="mt-1 text-lg font-semibold text-slate-950">{mainSchedule.name}</h2>
              <p className="mt-1 text-sm text-slate-500">
                {coursesCount.toLocaleString('pt-PT')} unidades curriculares
              </p>
            </div>
            <Link href="/horarios" className="text-sm font-medium text-blue-700 hover:text-blue-900">
              Consultar horário <span aria-hidden="true">→</span>
            </Link>
          </section>

          <section aria-label="Indicadores do horário" className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm text-slate-500">Aulas</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">
                {lessonsCount.toLocaleString('pt-PT')}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm text-slate-500">Salas no catálogo</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">
                {roomsCount.toLocaleString('pt-PT')}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm text-slate-500">Problemas detetados</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">
                {totalProblems.toLocaleString('pt-PT')}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {errors.toLocaleString('pt-PT')} erros · {warnings.toLocaleString('pt-PT')} avisos
              </p>
            </div>
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="font-semibold text-slate-950">O que precisa de atenção</h2>
              {totalProblems === 0 ? (
                <p className="mt-2 text-sm text-slate-600">Não foram detetados problemas no horário oficial.</p>
              ) : (
                <>
                  <p className="mt-2 text-sm text-slate-600">
                    Existem problemas que podem afetar a distribuição de aulas e salas.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2 text-xs">
                    <span className="rounded-md bg-rose-50 px-2.5 py-1.5 font-medium text-rose-800">
                      {errors.toLocaleString('pt-PT')} erros
                    </span>
                    <span className="rounded-md bg-amber-50 px-2.5 py-1.5 font-medium text-amber-800">
                      {warnings.toLocaleString('pt-PT')} avisos
                    </span>
                  </div>
                </>
              )}
              <Link href="/regras" className="mt-4 inline-flex text-sm font-medium text-blue-700 hover:text-blue-900">
                Consultar problemas <span aria-hidden="true" className="ml-1">→</span>
              </Link>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="font-semibold text-slate-950">Ações principais</h2>
              <div className="mt-3 divide-y divide-slate-100">
                <Link href="/alocacao" className="flex items-center justify-between py-3 text-sm hover:text-blue-700">
                  <span><span className="font-medium text-slate-900">Atribuir salas</span><span className="mt-0.5 block text-xs text-slate-500">Ver aulas sem sala ou com incompatibilidades</span></span>
                  <span aria-hidden="true" className="text-slate-400">→</span>
                </Link>
                <Link href="/mudancas" className="flex items-center justify-between py-3 text-sm hover:text-blue-700">
                  <span><span className="font-medium text-slate-900">Simular alterações</span><span className="mt-0.5 block text-xs text-slate-500">Testar mudanças sem alterar o horário oficial</span></span>
                  <span aria-hidden="true" className="text-slate-400">→</span>
                </Link>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
