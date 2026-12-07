import Link from 'next/link';
import { prisma } from '@/lib/prisma';

// @next-codemod-ignore
export const instant = false;

export default async function HorariosPage() {
  const mainSchedule = await prisma.schedule.findFirst({
    where: { isMain: true },
    orderBy: { createdAt: 'asc' },
  });

  const lessons = mainSchedule
    ? await prisma.lesson.findMany({
        where: { scheduleId: mainSchedule.id },
        include: {
          shift: { include: { course: true } },
          room: true,
          professor: true,
          violations: true,
        },
        orderBy: { startTime: 'asc' },
      })
    : [];

  const getDayName = (date: Date) => {
    const days = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
    return days[date.getDay()];
  };
  const formatTime = (date: Date) =>
    date.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Horários &amp; Aulas</h1>
          <p className="text-slate-500 text-sm mt-1">{mainSchedule ? mainSchedule.name : 'Ainda não existe um horário oficial'}</p>
          {mainSchedule && <p className="text-xs text-slate-400 mt-1">{lessons.length} aulas no horário oficial</p>}
        </div>
        <Link href="/" className="text-sm text-blue-600 hover:underline">&larr; Voltar ao Início</Link>
      </div>

      {!mainSchedule ? (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
          <p className="text-sm text-slate-600">Carrega os dados de demonstração para consultar um horário.</p>
          <Link href="/importar" className="text-sm text-blue-600 hover:underline">Ir para Transformação &amp; Estado da BD</Link>
        </div>
      ) : lessons.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-5 text-sm text-slate-500">O horário oficial ainda não tem aulas.</div>
      ) : (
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
                {lessons.map((lesson) => {
                  const startTime = new Date(lesson.startTime);
                  const endTime = new Date(lesson.endTime);
                  return (
                    <tr key={lesson.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-slate-900">{getDayName(startTime)}</div>
                        <div className="text-xs text-slate-500">{formatTime(startTime)} - {formatTime(endTime)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800">{lesson.shift.course.acronym}</div>
                        <div className="text-xs text-slate-500">{lesson.shift.course.name}</div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{lesson.shift.name}</div>
                        <div className="text-xs text-slate-500">{lesson.shift.enrolledStudents} alunos {lesson.shift.roomTypeReq && '· ' + lesson.shift.roomTypeReq}</div>
                      </td>
                      <td className="px-4 py-3">
                        {lesson.professor?.name ?? <span className="text-slate-400 italic">Não atribuído</span>}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {lesson.room ? (
                          <div>
                            <div className="font-medium text-slate-800">{lesson.room.name}</div>
                            <div className="text-xs text-slate-500">{lesson.room.capacity} lugares ({lesson.room.type})</div>
                          </div>
                        ) : <span className="text-xs font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-800">Sem sala</span>}
                      </td>
                      <td className="px-4 py-3">
                        {lesson.violations.length > 0 ? (
                          <div className="space-y-1">
                            {lesson.violations.map((violation) => (
                              <span key={violation.id} className={'inline-block text-[11px] font-semibold px-2 py-0.5 rounded mr-1 ' +
                                (violation.severity === 'ERRO' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800')}
                                title={violation.description}>
                                {violation.ruleCode || violation.severity}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">✓ Conforme</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}