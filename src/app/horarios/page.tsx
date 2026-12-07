import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { PageHeader } from '@/components/PageHeader';

// @next-codemod-ignore
export const instant = false;

const PAGE_SIZE = 50;

type HorariosPageProps = {
  searchParams: Promise<{ page?: string }>;
};

export default async function HorariosPage({ searchParams }: HorariosPageProps) {
  const params = await searchParams;
  const requestedPage = Number.parseInt(params.page ?? '1', 10);
  const safeRequestedPage = Number.isFinite(requestedPage) && requestedPage > 0
    ? requestedPage
    : 1;

  const mainSchedule = await prisma.schedule.findFirst({
    where: { isMain: true },
    orderBy: { createdAt: 'asc' },
  });

  const [totalLessons, lessons] = mainSchedule
    ? await Promise.all([
        prisma.lesson.count({ where: { scheduleId: mainSchedule.id } }),
        prisma.lesson.findMany({
          where: { scheduleId: mainSchedule.id },
          include: {
            shift: { include: { course: true } },
            room: true,
            professor: true,
            violations: true,
          },
          orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
          take: PAGE_SIZE,
          skip: (safeRequestedPage - 1) * PAGE_SIZE,
        }),
      ])
    : [0, []];

  const pageCount = Math.max(1, Math.ceil(totalLessons / PAGE_SIZE));
  const page = Math.min(safeRequestedPage, pageCount);

  const getDayName = (date: Date) => [
    'Domingo',
    'Segunda-feira',
    'Terça-feira',
    'Quarta-feira',
    'Quinta-feira',
    'Sexta-feira',
    'Sábado',
  ][date.getUTCDay()];

  const formatTime = (date: Date) =>
    date.toLocaleTimeString('pt-PT', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
    });

  const formatDate = (date: Date) =>
    date.toLocaleDateString('pt-PT', { timeZone: 'UTC' });

  return (
    <div>
      <PageHeader
        title="Horário"
        description={mainSchedule?.name ?? 'Consulta as aulas do horário oficial.'}
        action={mainSchedule ? (
          <span className="text-sm tabular-nums text-slate-500">
            {totalLessons.toLocaleString('pt-PT')} aulas
          </span>
        ) : undefined}
      />

      {!mainSchedule ? (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-600">Ainda não existe um horário oficial.</p>
          <Link href="/importar" className="mt-3 inline-flex text-sm font-medium text-blue-700 hover:text-blue-900">
            Importar horário <span aria-hidden="true" className="ml-1">→</span>
          </Link>
        </section>
      ) : totalLessons === 0 ? (
        <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
          O horário oficial ainda não tem aulas.
        </section>
      ) : (
        <>
          <div className="mb-3 flex items-center justify-between text-xs text-slate-500">
            <span>
              A mostrar {((page - 1) * PAGE_SIZE + 1).toLocaleString('pt-PT)}–
              {Math.min(page * PAGE_SIZE, totalLessons).toLocaleString('pt-PT')}
              {' de '}{totalLessons.toLocaleString('pt-PT')}
            </span>
            <span>Página {page} de {pageCount}</span>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <tr>
                    <th scope="col" className="px-4 py-3">Dia e hora</th>
                    <th scope="col" className="px-4 py-3">Unidade curricular / turno</th>
                    <th scope="col" className="px-4 py-3">Sala</th>
                    <th scope="col" className="px-4 py-3">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lessons.map((lesson) => {
                    const errors = lesson.violations.filter((item) => item.severity === 'ERRO').length;
                    const warningCount = lesson.violations.length - errors;
                    const issueCount = lesson.violations.length;

                    return (
                      <tr key={lesson.id} className="align-top hover:bg-slate-50/70">
                        <td className="whitespace-nowrap px-4 py-3">
                          <p className="font-medium text-slate-900">{getDayName(lesson.date)}</p>
                          <p className="mt-0.5 text-xs text-slate-500">{formatDate(lesson.date)}</p>
                          <p className="mt-1 text-xs tabular-nums text-slate-700">
                            {formatTime(lesson.startTime)}–{formatTime(lesson.endTime)}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">{lesson.shift.course.acronym}</p>
                          <p className="mt-0.5 text-xs text-slate-600">{lesson.shift.course.name}</p>
                          <p className="mt-1 text-xs text-slate-500">
                            {lesson.shift.name} · {lesson.shift.enrolledStudents} alunos
                            {lesson.shift.className ? ' · ' + lesson.shift.className : ''}
                          </p>
                          {lesson.professor && (
                            <p className="mt-1 text-xs text-slate-500">{lesson.professor.name}</p>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          {lesson.room ? (
                            <span className="font-medium text-slate-800">{lesson.room.name}</span>
                          ) : lesson.requiresRoom ? (
                            <span className="text-xs font-medium text-amber-800">Por atribuir</span>
                          ) : (
                            <span className="text-xs text-slate-500">Não necessária</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {issueCount === 0 ? (
                            <span className="text-xs text-emerald-700">Sem problemas</span>
                          ) : (
                            <span
                              title={lesson.violations.map((item) => item.description).join('\n')}
                              className={'inline-flex rounded-md px-2 py-1 text-xs font-medium ' +
                                (errors > 0
                                  ? 'bg-rose-50 text-rose-800'
                                  : 'bg-amber-50 text-amber-800')}
                            >
                              {issueCount} {issueCount === 1 ? 'problema' : 'problemas'}
                              {warningCount > 0 && errors > 0 ? ' · ' + warningCount + ' avisos' : ''}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {pageCount > 1 && (
            <nav aria-label="Paginação das aulas" className="mt-4 flex items-center justify-between">
              {page > 1 ? (
                <Link href={'/horarios?page=' + (page - 1)} className="text-sm font-medium text-blue-700 hover:text-blue-900">
                  ← Anterior
                </Link>
              ) : <span />}
              <span className="text-xs text-slate-500">Página {page} de {pageCount}</span>
              {page < pageCount ? (
                <Link href={'/horarios?page=' + (page + 1)} className="text-sm font-medium text-blue-700 hover:text-blue-900">
                  Seguinte →
                </Link>
              ) : <span />}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
