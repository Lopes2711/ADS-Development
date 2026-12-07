import { prisma } from '@/lib/prisma';
import { revalidatePath } from 'next/cache';

/** Revalida as páginas que apresentam informação sobre horários e violações. */
export function refreshSchedulePages() {
  revalidatePath('/');
  revalidatePath('/horarios');
  revalidatePath('/regras');
  revalidatePath('/alocacao');
  revalidatePath('/mudancas');
  revalidatePath('/importar');
}

export async function getMainSchedule() {
  const schedule = await prisma.schedule.findFirst({
    where: { isMain: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!schedule) {
    throw new Error('Ainda não existe um horário principal para criar uma simulação.');
  }
  return schedule;
}

/**
 * Insere cópias em lotes para evitar milhares de operações individuais
 * quando o horário contém muitas aulas.
 */
