import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { RuleToggle } from '@/components/RuleToggle';
import { RuleParameterEditor } from '@/components/RuleParameterEditor';
import { PageHeader } from '@/components/PageHeader';

// @next-codemod-ignore
export const instant = false;

const PAGE_SIZE = 50;

type RegrasPageProps = {
  searchParams: Promise<{ page?: string; severity?: string }>;
};

export default async function RegrasPage({ searchParams }: RegrasPageProps) {
  const params = await searchParams;
  const requestedPage = Number.parseInt(params.page ?? '1', 10);
  const safeRequestedPage = Number.isFinite(requestedPage) && requestedPage > 0
    ? requestedPage
    : 1;
  const severity = params.severity === 'ERRO' || params.severity === 'AVISO'
    ? params.severity
    : 'TODOS';
  const violationWhere = severity === 'TODOS' ? {} : { severity };

  const [rules, counts] = await Promise.all([
    prisma.rule.findMany({ orderBy: { code: 'asc' } }),
    prisma.violation.groupBy({
      by: ['severity'],
      _count: { _all: true },
    }),
  ]);

  const errorCount = counts.find((item) => item.severity === 'ERRO')?._count._all ?? 0;
  const warningCount = counts.find((item) => item.severity === 'AVISO')?._count._all ?? 0;
  const totalViolations = errorCount + warningCount;
  const selectedCount = severity === 'ERRO'
    ? errorCount
    : severity === 'AVISO'
      ? warningCount
      : totalViolations;

  const pageCount = Math.max(1, Math.ceil(selectedCount / PAGE_SIZE));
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
      { severity: 'desc' },
      { scheduleId: 'asc' },
      { ruleCode: 'asc' },
      { id: 'asc' },
    ],
    take: PAGE_SIZE,
    skip: (page - 1) * PAGE_SIZE,
  });

  const activeRules = rules.filter((rule) => rule.isActive).length;
  const queryForPage = (nextPage: number) =>
    '/regras?page=' + nextPage + (severity === 'TODOS' ? '' : '&severity=' + severity);

  return (
    <div>
      <PageHeader
        title="Problemas"
        description="Problemas encontrados no horário oficial e nas simulações. Ajusta as regras quando necessário."
      />

      <details className="mb-5 overflow-hidden rounded-xl border border-slate-200 bg-white">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 text-sm font-medium text-slate-800 hover:bg-slate-50">
          <span>Configurar regras <span className="ml-1 text-slate-500">({activeRules} ativas de {rules.length})</span></span>
          <span aria-hidden="true" className="text-slate-400">⌄</span>
        </summary>
        <div className="divide-y divide-slate-100 border-t border-slate-200">
          {rules.map((rule) => (
            <div key={rule.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">{rule.name}</h2>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                    {rule.code}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-5 text-slate-600">{rule.description}</p>
                {rule.code === 'MAX_3H_CONSECUTIVAS' && (
                  <div className="mt-3 max-w-md">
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
                          // O motor de regras utiliza 180 minutos como valor predefinido.
                        }
                        return 180;
                      })()}
                    />
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between gap-3 sm:min-w-24 sm:justify-end">
                <span className="text-xs text-slate-500">{rule.isActive ? 'Ativa' : 'Inativa'}</span>
                <RuleToggle ruleId={rule.id} isActive={rule.isActive} />
              </div>
            </div>
          ))}
        </div>
      </details>

      <section>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-950">Problemas detetados</h2>
            <p className="mt-1 text-sm text-slate-500">
              {selectedCount.toLocaleString('pt-PT')} resultados
            </p>
          </div>
          <div className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1 text-xs">
            {([
              { value: 'TODOS', label: 'Todos', count: totalViolations },
              { value: 'ERRO', label: 'Erros', count: errorCount },
              { value: 'AVISO', label: 'Avisos', count: warningCount },
            ] as const).map((filter) => (
              <Link
                key={filter.value}
                href={filter.value === 'TODOS' ? '/regras' : '/regras?severity=' + filter.value}
                aria-current={severity === filter.value ? 'page' : undefined}
                className={'rounded-md px-3 py-2 transition ' +
                  (severity === filter.value
                    ? 'bg-slate-900 font-medium text-white'
                    : 'text-slate-600 hover:bg-slate-100')}
              >
                {filter.label} ({filter.count.toLocaleString('pt-PT')})
              </Link>
            ))}
          </div>
        </div>

        {selectedCount === 0 ? (
          <div className="mt-4 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
            Não existem problemas nesta categoria.
          </div>
        ) : (
          <div className="mt-4 divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {violations.map((violation) => (
              <article key={violation.id} className="px-4 py-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={'rounded px-2 py-1 text-[11px] font-semibold ' +
                        (violation.severity === 'ERRO'
                          ? 'bg-rose-50 text-rose-800'
                          : 'bg-amber-50 text-amber-800')}>
                        {violation.severity === 'ERRO' ? 'Erro' : 'Aviso'}
                      </span>
                      <h3 className="text-sm font-semibold text-slate-900">
                        {violation.lesson.shift.course.acronym} · {violation.lesson.shift.name}
                      </h3>
                    </div>
                    <p className="mt-2 text-sm text-slate-700">{violation.description}</p>
                    {violation.relatedLesson && (
                      <p className="mt-1 text-xs text-slate-500">
                        Também envolve {violation.relatedLesson.shift.course.acronym} · {violation.relatedLesson.shift.name}
                      </p>
                    )}
                    <p className="mt-2 text-xs text-slate-500">
                      {violation.lesson.date.toLocaleDateString('pt-PT', { timeZone: 'UTC' })}
                      {' · '}
                      {violation.lesson.startTime.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })}
                      {'–'}
                      {violation.lesson.endTime.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })}
                      {' · '}
                      {violation.schedule.name}
                      {violation.ruleCode ? ' · ' + violation.ruleCode : ''}
                    </p>
                  </div>
                  <div className="shrink-0 text-xs text-slate-500 sm:text-right">
                    {violation.lesson.room?.name ?? (violation.lesson.requiresRoom ? 'Sem sala' : 'Sem sala necessária')}
                    {violation.lesson.professor?.name ? ' · ' + violation.lesson.professor.name : ''}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        {pageCount > 1 && (
          <nav aria-label="Paginação dos problemas" className="mt-4 flex items-center justify-between">
            {page > 1 ? (
              <Link href={queryForPage(page - 1)} className="text-sm font-medium text-blue-700 hover:text-blue-900">
                ← Anterior
              </Link>
            ) : <span />}
            <span className="text-xs text-slate-500">
              {((page - 1) * PAGE_SIZE + 1).toLocaleString('pt-PT')}–
              {Math.min(page * PAGE_SIZE, selectedCount).toLocaleString('pt-PT')}
              {' de '}{selectedCount.toLocaleString('pt-PT')}
            </span>
            {page < pageCount ? (
              <Link href={queryForPage(page + 1)} className="text-sm font-medium text-blue-700 hover:text-blue-900">
                Seguinte →
              </Link>
            ) : <span />}
          </nav>
        )}
      </section>
    </div>
  );
}
