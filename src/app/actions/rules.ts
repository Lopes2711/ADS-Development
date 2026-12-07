'use server';

import { prisma } from '@/lib/prisma';
import { evaluateScheduleRules } from '@/lib/ruleEngine';
import { refreshSchedulePages } from './shared';

/** Reavalia as regras de todos os horários existentes. */
export async function reevaluateScheduleAction(): Promise<void> {
  await evaluateScheduleRules();
  refreshSchedulePages();
}

/** Requisito 2: Ativar ou desativar uma regra de funcionamento. */
export async function toggleRuleAction(ruleId: string, isActive: boolean): Promise<void> {
  await prisma.rule.update({ where: { id: ruleId }, data: { isActive } });
  await evaluateScheduleRules();
  refreshSchedulePages();
}

/** Requisito 4: Atribuir ou remover a sala de uma aula. */

export async function updateMaxConsecutiveDurationAction(
  ruleId: string,
  maxDurationMinutes: number,
): Promise<void> {
  if (
    !Number.isInteger(maxDurationMinutes) ||
    maxDurationMinutes < 60 ||
    maxDurationMinutes > 480 ||
    maxDurationMinutes % 15 !== 0
  ) {
    throw new Error('O limite deve estar entre 60 e 480 minutos, em intervalos de 15 minutos.');
  }

  const rule = await prisma.rule.findUnique({ where: { id: ruleId } });
  if (!rule || rule.code !== 'MAX_3H_CONSECUTIVAS') {
    throw new Error('A regra selecionada não permite editar este parâmetro.');
  }

  let parameters: Record<string, unknown> = {};
  if (rule.parameters) {
    try {
      const parsed: unknown = JSON.parse(rule.parameters);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        parameters = parsed as Record<string, unknown>;
      }
    } catch {
      // Recria apenas o parâmetro conhecido se o JSON anterior estiver inválido.
    }
  }

  parameters.maxDurationMinutes = maxDurationMinutes;

  await prisma.rule.update({
    where: { id: ruleId },
    data: { parameters: JSON.stringify(parameters) },
  });

  await evaluateScheduleRules();
  refreshSchedulePages();
}
