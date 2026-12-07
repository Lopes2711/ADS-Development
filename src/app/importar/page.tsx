import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { seedDataAction } from '@/app/actions';

// @next-codemod-ignore
export const instant = false;

export default async function ImportarPage() {
  const mainSchedule = await prisma.schedule.findFirst({
    where: { isMain: true },
    orderBy: { createdAt: 'asc' },
  });

  const [
    coursesCount,
    shiftsCount,
    professorsCount,
    roomsCount,
    lessonsCount,
    rulesCount,
    violationsCount,
    scenarioCount,
  ] = await Promise.all([
    prisma.course.count(),
    prisma.shift.count(),
    mainSchedule
      ? prisma.professor.count({
          where: { lessons: { some: { scheduleId: mainSchedule.id } } },
        })
      : prisma.professor.count(),
    prisma.room.count(),
    mainSchedule
      ? prisma.lesson.count({ where: { scheduleId: mainSchedule.id } })
      : prisma.lesson.count(),
    prisma.rule.count(),
    mainSchedule
      ? prisma.violation.count({ where: { scheduleId: mainSchedule.id } })
      : prisma.violation.count(),
    mainSchedule
      ? prisma.schedule.count({ where: { parentScheduleId: mainSchedule.id } })
      : prisma.schedule.count(),
  ]);

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Transformação &amp; Estado da BD</h1>
          <p className="text-slate-500 text-sm mt-1">
            Requisito 2 — Importação, normalização e persistência dos dados em SQLite via Prisma
          </p>
        </div>
        <Link href="/" className="text-sm text-blue-600 hover:underline">&larr; Voltar ao Início</Link>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div>
          <h2 className="font-semibold text-slate-900">Importar o horário e o catálogo de salas</h2>
          <p className="text-sm text-slate-600 mt-1">
            O importador lê os dois CSVs de exemplo do projeto, transforma os registos e cria o horário oficial.
            Não é necessário enviar os ficheiros para o GitHub.
          </p>
        </div>

        <div className="space-y-2 text-sm text-slate-700">
          <p className="font-semibold">1. Copia os ficheiros CSV para a pasta local <code>data/raw</code></p>
          <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs text-slate-100">{`data/raw/HorarioDeExemplo.csv
data/raw/ClassroomsCatalog.csv`}</pre>
          <p className="font-semibold mt-3">2. Na raiz do projeto, executa no terminal:</p>
          <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs text-slate-100">{`npm run import:timetable -- --timetable "./data/raw/HorarioDeExemplo.csv" --rooms "./data/raw/ClassroomsCatalog.csv"`}</pre>
          <p className="text-xs text-slate-500">
            O importador pode ser executado novamente: substitui a versão anterior com o mesmo nome,
            preserva outros horários e não apaga unidades curriculares, turnos ou salas que não pertençam a esta importação.
          </p>
        </div>

        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          O CSV de exemplo não contém a associação entre aulas e docentes. Por isso, as aulas importadas
          ficam inicialmente sem docente. As 16 linhas sem data também não são importadas.
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-slate-900">Estado atual da base de dados</h2>
            <p className="text-xs text-slate-500 mt-1">
              {mainSchedule
                ? 'Horário oficial: ' + mainSchedule.name
                : 'Ainda não existe um horário oficial.'}
            </p>
          </div>
          <span className="text-xs text-slate-500">{scenarioCount} cenários associados</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
          <div className="p-3 bg-slate-50 rounded border border-slate-100">
            <div className="text-2xl font-bold text-slate-900">{coursesCount.toLocaleString('pt-PT')}</div>
            <div className="text-xs text-slate-500 mt-1 uppercase font-medium">UCs</div>
          </div>
          <div className="p-3 bg-slate-50 rounded border border-slate-100">
            <div className="text-2xl font-bold text-slate-900">{shiftsCount.toLocaleString('pt-PT')}</div>
            <div className="text-xs text-slate-500 mt-1 uppercase font-medium">Turnos</div>
          </div>
          <div className="p-3 bg-slate-50 rounded border border-slate-100">
            <div className="text-2xl font-bold text-slate-900">{professorsCount.toLocaleString('pt-PT')}</div>
            <div className="text-xs text-slate-500 mt-1 uppercase font-medium">Docentes associados</div>
          </div>
          <div className="p-3 bg-slate-50 rounded border border-slate-100">
            <div className="text-2xl font-bold text-slate-900">{roomsCount.toLocaleString('pt-PT')}</div>
            <div className="text-xs text-slate-500 mt-1 uppercase font-medium">Salas</div>
          </div>
          <div className="p-3 bg-slate-50 rounded border border-slate-100">
            <div className="text-2xl font-bold text-slate-900">{lessonsCount.toLocaleString('pt-PT')}</div>
            <div className="text-xs text-slate-500 mt-1 uppercase font-medium">Aulas no horário oficial</div>
          </div>
          <div className="p-3 bg-slate-50 rounded border border-slate-100">
            <div className="text-2xl font-bold text-blue-600">{rulesCount.toLocaleString('pt-PT')}</div>
            <div className="text-xs text-slate-500 mt-1 uppercase font-medium">Regras configuradas</div>
          </div>
          <div className="p-3 bg-slate-50 rounded border border-slate-100">
            <div className="text-2xl font-bold text-rose-600">{violationsCount.toLocaleString('pt-PT')}</div>
            <div className="text-xs text-slate-500 mt-1 uppercase font-medium">Violações no horário oficial</div>
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-amber-200 bg-amber-50 p-4 space-y-2">
        <h2 className="font-semibold text-sm text-amber-900">Dados de demonstração</h2>
        <p className="text-xs text-amber-900">
          Esta opção repõe os dados fictícios de demonstração e apaga os horários, cursos, turnos,
          salas e violações atualmente guardados. Não a uses depois de importares os CSVs, a menos
          que queiras mesmo substituir os dados atuais.
        </p>
        <form action={seedDataAction}>
          <button
            type="submit"
            className="text-xs bg-amber-700 hover:bg-amber-800 text-white font-medium px-3 py-1.5 rounded transition cursor-pointer"
          >
            Repor dados Demo (substitui os dados atuais)
          </button>
        </form>
      </section>
    </div>
  );
}
