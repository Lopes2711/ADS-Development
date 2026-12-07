import Link from 'next/link';
import { prisma } from '@/lib/prisma';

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

  const getDayName = (date: Date) => {
    const days = [
      'Domingo',
      'Segunda-feira',
      'Terça-feira',
      'Quarta-feira',
      'Quinta-feira',
      'Sexta-feira',
      'Sábado',
    ];
    return days[date.getUTCDay()];
  };
  const formatTime = (date: Date) =>
    date.toLocaleTimeString('pt-PT', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
    });
  const formatDate = (date: Date) =>
    date.toLocaleDateString('pt-PT', { timeZone: 'UTC' });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Horários &amp; Aulas</h1>
          <p className="text-slate-500 text-sm mt-1">
            {mainSchedule ? mainSchedule.name : 'Ainda não existe um horário oficial'}
          </p>
          {mainSchedule && (
            <p className="text-xs text-slate-400 mt-1">
              {totalLessons.toLocaleString('pt-PT')} aulas no horário oficial
            </p>
          )}
        </div>
        <Link href="/" className="text-sm text-blue-600 hover:underline">&larr; Voltar ao Início</Link>
      </div>

      {!mainSchedule ? (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
          <p className="text-sm text-slate-600">Importa um horário ou carrega os dados de demonstração para consultar as aulas.</p>
          <Link href="/importar" className="text-sm text-blue-600 hover:underline">Ir para Importação de Dados</Link>
        </div>
      ) : totalLessons === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-5 text-sm text-slate-500">
          O horário oficial ainda não tem aulas.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">
              A mostrar {((page - 1) * PAGE_SIZE + 1).toLocaleString('pt-PT')}–
              {Math.min(page * PAGE_SIZE, totalLessons).toLocaleString('pt-PT')}
              {' de '}
              {totalLessons.toLocaleString('pt-PT')} aulas
            </p>
            <p className="text-xs text-slate-500">Página {page} de {pageCount}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase">
                  <tr>
                    <th className="px-4 py-3">Dia &amp; Hora</th>
                    <th className="px-4 py-3">Unidade Curricular</th>
                    <th className="px-4 py-3">Turno / Alunos</th>
                    <th className="px-4 py-3">Docente</th>
                    <th className="px-4 py-3">Sala</th>
                    <th className="px-4 py-3">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lessons.map((lesson) => (
                    <tr key={lesson.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-slate-900">{getDayName(lesson.date)}</div>
                        <div className="text-xs text-slate-500">{formatDate(lesson.date)}</div>
                        <div className="text-xs text-slate-500">{formatTime(lesson.startTime)} - {formatTime(lesson.endTime)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800">{lesson.shift.course.acronym}</div>
                        <div className="text-xs text-slate-500">{lesson.shift.course.name}</div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{lesson.shift.name}</div>
                        <div className="text-xs text-slate-500">
                          {lesson.shift.enrolledStudents} alunos
                          {lesson.shift.className ? ' · ' + lesson.shift.className : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {lesson.professor?.name ?? <span className="text-slate-400 italic">Não atribuído</span>}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {lesson.room ? (
                          <div>
                            <div className="font-medium text-slate-800">{lesson.room.name}</div>
                            <div className="text-xs text-slate-500">
                              {lesson.room.capacity.toLocaleString('pt-PT')} lugares ({lesson.room.type})
                            </div>
                          </div>
                        ) : lesson.requiresRoom ? (
                          <span className="text-xs font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-800">Sem sala</span>
                        ) : (
                          <span className="text-xs text-slate-500">Não necessita</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {lesson.violations.length > 0 ? (
                          <div className="space-y-1">
                            {lesson.violations.map((violation) => (
                              <span
                                key={violation.id}
                                className={'inline-block text-[11px] font-semibold px-2 py-0.5 rounded mr-1 ' +
                                  (violation.severity === 'ERRO'
                                    ? 'bg-rose-100 text-rose-700'
                                    : 'bg-amber-100 text-amber-800')}
                                title={violation.description}
                              >
                                {violation.ruleCode || violation.severity}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                            ✓ Conforme
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {pageCount > 1 && (
            <nav aria-label="Paginação das aulas" className="flex items-center justify-between pt-2">
              {page > 1 ? (
                <Link
                  href={'/horarios?page=' + (page - 1)}
                  className="text-sm text-blue-600 hover:underline"
                >
                  &larr; Anterior
                </Link>
              ) : <span />}
              <span className="text-xs text-slate-500">Página {page} de {pageCount}</span>
              {page < pageCount ? (
                <Link
                  href={'/horarios?page=' + (page + 1)}
                  className="text-sm text-blue-600 hover:underline"
                >
                  Seguinte &rarr;
                </Link>
              ) : <span />}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
