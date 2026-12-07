import Link from 'next/link';
import { prisma } from '@/lib/prisma';

// @next-codemod-ignore
export const instant = false;

export default async function HomePage() {
  const mainSchedule = await prisma.schedule.findFirst({
    where: { isMain: true },
    orderBy: { createdAt: 'asc' },
  });

  const [lessonsCount, coursesCount, roomsCount, violationsCount, violations] = await Promise.all([
    mainSchedule
      ? prisma.lesson.count({ where: { scheduleId: mainSchedule.id } })
      : Promise.resolve(0),
    prisma.course.count(),
    prisma.room.count(),
    mainSchedule
      ? prisma.violation.count({ where: { scheduleId: mainSchedule.id } })
      : Promise.resolve(0),
    mainSchedule
      ? prisma.violation.findMany({
          where: { scheduleId: mainSchedule.id },
          include: {
            lesson: {
              include: {
                shift: { include: { course: true } },
                room: true,
                professor: true,
              },
            },
          },
          orderBy: { severity: 'asc' },
          take: 10,
        })
      : Promise.resolve([]),
  ]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Gestão de Horários ISCTE</h1>
        <p className="text-slate-500 mt-1">Projeto 1 — Arquitetura e Desenho de Software</p>
        {mainSchedule && (
          <p className="text-xs text-slate-400 mt-1">Horário oficial: {mainSchedule.name}</p>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-lg border border-slate-200">
          <div className="text-xs uppercase font-medium text-slate-500">Aulas no horário oficial</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{lessonsCount}</div>
        </div>
        <div className="bg-white p-4 rounded-lg border border-slate-200">
          <div className="text-xs uppercase font-medium text-slate-500">UCs (Cursos)</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{coursesCount}</div>
        </div>
        <div className="bg-white p-4 rounded-lg border border-slate-200">
          <div className="text-xs uppercase font-medium text-slate-500">Salas</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{roomsCount}</div>
        </div>
        <div className="bg-white p-4 rounded-lg border border-slate-200">
          <div className="text-xs uppercase font-medium text-slate-500">Violações no horário oficial</div>
          <div className="text-2xl font-bold text-rose-600 mt-1">{violationsCount.toLocaleString('pt-PT')}</div>
        </div>
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900">Módulos</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Link href="/horarios" className="p-4 bg-white border border-slate-200 rounded-lg hover:border-blue-500 hover:shadow-sm transition">
            <div className="font-semibold text-slate-900">📅 Horários &amp; Aulas</div>
            <div className="text-sm text-slate-500 mt-1">Consultar aulas, horários e docentes do horário oficial.</div>
          </Link>
          <Link href="/regras" className="p-4 bg-white border border-slate-200 rounded-lg hover:border-blue-500 hover:shadow-sm transition">
            <div className="font-semibold text-slate-900">⚖️ Regras &amp; Violações (Req. 2)</div>
            <div className="text-sm text-slate-500 mt-1">Configurar regras e consultar violações do horário e dos cenários.</div>
          </Link>
          <Link href="/alocacao" className="p-4 bg-white border border-slate-200 rounded-lg hover:border-blue-500 hover:shadow-sm transition">
            <div className="font-semibold text-slate-900">🏫 Alocação de Salas (Req. 4)</div>
            <div className="text-sm text-slate-500 mt-1">Comparar salas disponíveis, capacidade, tipo e equipamentos.</div>
          </Link>
          <Link href="/mudancas" className="p-4 bg-white border border-slate-200 rounded-lg hover:border-blue-500 hover:shadow-sm transition">
            <div className="font-semibold text-slate-900">⚡ Mudanças Ad-hoc (Req. 8)</div>
            <div className="text-sm text-slate-500 mt-1">Criar cenários de desdobramento e alteração de docentes.</div>
          </Link>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold text-slate-900">Últimas violações do Horário Oficial ({violationsCount.toLocaleString('pt-PT')})</h2>
          <Link href="/regras" className="text-xs text-blue-600 hover:underline">Ver todas &rarr;</Link>
        </div>
        {violationsCount === 0 ? (
          <p className="text-sm text-slate-500">{mainSchedule ? 'Nenhuma violação detetada no horário oficial.' : 'Ainda não existe um horário oficial. Carrega os dados de demonstração para começar.'}</p>
        ) : (
          <>
          <ul className="divide-y divide-slate-100 text-sm">
            {violations.map((violation) => (
              <li key={violation.id} className="py-2.5 flex items-start justify-between gap-3">
                <div>
                  <span className={'inline-block text-xs font-bold px-2 py-0.5 rounded mr-2 ' +
                    (violation.severity === 'ERRO' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800')}>
                    {violation.severity}
                  </span>
                  <span className="font-medium text-slate-800">
                    {violation.lesson.shift.course.acronym} ({violation.lesson.shift.name})
                  </span>
                  <p className="text-xs text-slate-600 mt-0.5">{violation.description}</p>
                </div>
                {violation.ruleCode && <span className="text-[11px] font-mono text-slate-400 shrink-0">{violation.ruleCode}</span>}
              </li>
            ))}
          </ul>
          {violationsCount > violations.length && (
            <p className="text-xs text-slate-500">
              A mostrar {violations.length} das {violationsCount.toLocaleString('pt-PT')} violações.{' '}
              <Link href="/regras" className="text-blue-600 hover:underline">Ver todas</Link>
            </p>
          )}
          </>
        )}
      </div>
    </div>
  );
}