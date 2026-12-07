import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { RuleToggle } from '@/components/RuleToggle';
import { RuleParameterEditor } from '@/components/RuleParameterEditor';

// @next-codemod-ignore
export const instant = false;

const PAGE_SIZE = 50;

type RegrasPageProps = {
  searchParams: Promise<{ page?: string }>;
};

export default async function RegrasPage({ searchParams }: RegrasPageProps) {
  const params = await searchParams;
  const requestedPage = Number.parseInt(params.page ?? '1', 10);
  const safeRequestedPage = Number.isFinite(requestedPage) && requestedPage > 0
    ? requestedPage
    : 1;

  const violationWhere = {};
  const [rules, totalViolations] = await Promise.all([
    prisma.rule.findMany({ orderBy: { code: 'asc' } }),
    prisma.violation.count({ where: violationWhere }),
  ]);

  const pageCount = Math.max(1, Math.ceil(totalViolations / PAGE_SIZE));
  const page = Math.min(safeRequestedPage, pageCount);

  const violations = await prisma.violation.findMany({
    where: violationWhere,
    include: {
      schedule: { select: { id: true, name: true } },
      lesson: {
        include: {
          shift: { include: { course: true } },
          room: true,
          professor: true,
        },
      },
      relatedLesson: {
        include: {
          shift: { include: { course: true } },
        },
      },
    },
    orderBy: [
      { severity: 'asc' },
      { scheduleId: 'asc' },
      { ruleCode: 'asc' },
      { id: 'asc' },
    ],
    take: PAGE_SIZE,
    skip: (page - 1) * PAGE_SIZE,
  });

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Regras &amp; Violações</h1>
          <p className="text-slate-500 text-sm mt-1">
            Requisito 2 — Motor de regras e validação de integridade
          </p>
        </div>
        <Link href="/" className="text-sm text-blue-600 hover:underline">&larr; Voltar ao Início</Link>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900">
          Regras configuradas ({rules.length})
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {rules.map((rule) => (
            <div key={rule.id} className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-50 text-blue-700">
                  {rule.code}
                </span>
                <span className="text-xs font-semibold text-slate-600">
                  {rule.isActive ? 'Ativa' : 'Inativa'}
                </span>
              </div>
              <h3 className="font-semibold text-slate-900 text-sm">{rule.name}</h3>
              <p className="text-xs text-slate-600 leading-relaxed">{rule.description}</p>
              {rule.code === 'MAX_3H_CONSECUTIVAS' && (
                <RuleParameterEditor
                  ruleId={rule.id}
                  initialMinutes={(() => {
                    try {
                      const parsed: unknown = JSON.parse(rule.parameters ?? '{}');
                      if (
                        typeof parsed === 'object' &&
                        parsed !== null &&
                        'maxDurationMinutes' in parsed &&
                        typeof parsed.maxDurationMinutes === 'number' &&
                        Number.isFinite(parsed.maxDurationMinutes)
                      ) {
                        return parsed.maxDurationMinutes;
                      }
                    } catch {
                      // O valor inicial usado pelo motor de regras é 180 minutos.
                    }
                    return 180;
                  })()}
                />
              )}
              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <span className="text-xs text-slate-500">Severidade: {rule.severity}</span>
                <RuleToggle ruleId={rule.id} isActive={rule.isActive} />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Violações detetadas ({totalViolations.toLocaleString('pt-PT')})
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              As violações são apresentadas por horário/cenário. A página carrega {PAGE_SIZE} registos de cada vez.
            </p>
          </div>
          <span className="text-xs text-slate-500">Página {page} de {pageCount}</span>
        </div>

        {totalViolations === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-5 text-sm text-slate-500">
            Não existem violações para os horários atualmente avaliados.
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden divide-y divide-slate-100">
            {violations.map((violation) => (
              <div key={violation.id} className="p-4 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={'text-xs font-bold px-2 py-0.5 rounded ' +
                    (violation.severity === 'ERRO'
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-amber-100 text-amber-800')}>
                    {violation.severity}
                  </span>
                  <span className="font-semibold text-sm text-slate-900">
                    {violation.lesson.shift.course.acronym} — {violation.lesson.shift.name}
                  </span>
                  {violation.ruleCode && (
                    <span className="text-xs font-mono text-slate-400">[{violation.ruleCode}]</span>
                  )}
                </div>
                <p className="text-xs text-slate-500">Horário: {violation.schedule.name}</p>
                <p className="text-sm text-slate-700">{violation.description}</p>
                {violation.relatedLesson && (
                  <p className="text-xs text-slate-500">
                    Outra aula envolvida: {violation.relatedLesson.shift.course.acronym} — {violation.relatedLesson.shift.name}
                  </p>
                )}
                <div className="text-xs text-slate-500 flex flex-wrap gap-4 mt-1">
                  <span>Docente: {violation.lesson.professor?.name ?? 'Não atribuído'}</span>
                  <span>Sala: {violation.lesson.room?.name ?? 'Sem sala'}</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {pageCount > 1 && (
          <nav aria-label="Paginação das violações" className="flex items-center justify-between pt-2">
            {page > 1 ? (
              <Link href={'/regras?page=' + (page - 1)} className="text-sm text-blue-600 hover:underline">
                &larr; Anterior
              </Link>
            ) : <span />}
            <span className="text-xs text-slate-500">
              {((page - 1) * PAGE_SIZE + 1).toLocaleString('pt-PT')}–
              {Math.min(page * PAGE_SIZE, totalViolations).toLocaleString('pt-PT')}
              {' de '}
              {totalViolations.toLocaleString('pt-PT')}
            </span>
            {page < pageCount ? (
              <Link href={'/regras?page=' + (page + 1)} className="text-sm text-blue-600 hover:underline">
                Seguinte &rarr;
              </Link>
            ) : <span />}
          </nav>
        )}
      </section>
    </div>
  );
}
