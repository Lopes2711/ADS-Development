import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { RuleToggle } from '@/components/RuleToggle';

// @next-codemod-ignore
export const instant = false;

export default async function RegrasPage() {
  const [rules, violations] = await Promise.all([
    prisma.rule.findMany({ orderBy: { code: 'asc' } }),
    prisma.violation.findMany({
      include: {
        schedule: true,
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
      orderBy: { severity: 'asc' },
    }),
  ]);

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Regras &amp; Violações</h1>
          <p className="text-slate-500 text-sm mt-1">Requisito 2 — Motor de regras e validação de integridade</p>
        </div>
        <Link href="/" className="text-sm text-blue-600 hover:underline">&larr; Voltar ao Início</Link>
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900">Regras Configuradas ({rules.length})</h2>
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
              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <span className="text-xs text-slate-500">Severidade: {rule.severity}</span>
                <RuleToggle ruleId={rule.id} isActive={rule.isActive} />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900">Violações Detetadas ({violations.length})</h2>
        {violations.length === 0 ? (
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
      </div>
    </div>
  );
}
