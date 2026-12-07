import { prisma } from '@/lib/prisma';
import { PageHeader } from '@/components/PageHeader';

// @next-codemod-ignore
export const instant = false;

export default async function ImportarPage() {
  const mainSchedule = await prisma.schedule.findFirst({
    where: { isMain: true },
    orderBy: { createdAt: 'asc' },
  });

  const [coursesCount, roomsCount, lessonsCount, professorsCount] = await Promise.all([
    prisma.course.count(),
    prisma.room.count(),
    mainSchedule
      ? prisma.lesson.count({ where: { scheduleId: mainSchedule.id } })
      : Promise.resolve(0),
    mainSchedule
      ? prisma.professor.count({ where: { lessons: { some: { scheduleId: mainSchedule.id } } } })
      : Promise.resolve(0),
  ]);

  return (
    <div>
      <PageHeader
        title="Importar dados"
        description="Carrega o horário e o catálogo de salas a partir dos ficheiros CSV guardados no teu computador."
      />

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold text-slate-950">Ficheiros necessários</h2>
        <div className="mt-3 space-y-2 text-sm text-slate-700">
          <p>Coloca os dois ficheiros nesta pasta, na raiz do projeto:</p>
          <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs leading-6 text-slate-100">{'data/raw/HorarioDeExemplo.csv\ndata/raw/ClassroomsCatalog.csv'}</pre>
          <p>Depois, executa este comando no terminal:</p>
          <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs leading-6 text-slate-100">{'npm run import:timetable -- --timetable "./data/raw/HorarioDeExemplo.csv" --rooms "./data/raw/ClassroomsCatalog.csv"'}</pre>
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-500">
          Podes repetir a importação. O horário de exemplo é atualizado sem substituir outros horários guardados.
          Os ficheiros CSV permanecem locais e não são enviados para o GitHub.
        </p>
      </section>

      <section className="mt-4 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-semibold text-slate-950">Dados na aplicação</h2>
            <p className="mt-1 text-sm text-slate-500">
              {mainSchedule ? mainSchedule.name : 'Ainda não foi importado nenhum horário.'}
            </p>
          </div>
          <span className={'rounded-md px-2.5 py-1 text-xs font-medium ' +
            (mainSchedule ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800')}>
            {mainSchedule ? 'Horário carregado' : 'Sem horário'}
          </span>
        </div>
        {mainSchedule && (
          <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div><dt className="text-xs text-slate-500">Aulas</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-slate-950">{lessonsCount.toLocaleString('pt-PT')}</dd></div>
            <div><dt className="text-xs text-slate-500">Unidades curriculares</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-slate-950">{coursesCount.toLocaleString('pt-PT')}</dd></div>
            <div><dt className="text-xs text-slate-500">Salas</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-slate-950">{roomsCount.toLocaleString('pt-PT')}</dd></div>
            <div><dt className="text-xs text-slate-500">Docentes associados</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-slate-950">{professorsCount.toLocaleString('pt-PT')}</dd></div>
          </dl>
        )}
      </section>

      <p className="mt-4 text-xs leading-5 text-slate-500">
        Nota: o CSV de exemplo não contém associações entre aulas e docentes. Essas associações têm de ser introduzidas na secção Simulações.
      </p>
    </div>
  );
}
