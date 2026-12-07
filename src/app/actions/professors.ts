'use server';

import { prisma } from '@/lib/prisma';
import { evaluateScheduleRules } from '@/lib/ruleEngine';
import { revalidatePath } from 'next/cache';
import { getMainSchedule, refreshSchedulePages } from './shared';

export async function createProfessorAction(
  name: string,
  email: string,
): Promise<{ id: string; name: string; email: string }> {
  const cleanName = name.trim();
  const cleanEmail = email.trim().toLocaleLowerCase();

  if (cleanName.length < 3) {
    throw new Error('O nome do docente deve ter pelo menos 3 caracteres.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Indica um endereço de email válido.');
  }

  try {
    const professor = await prisma.professor.create({
      data: { name: cleanName, email: cleanEmail },
      select: { id: true, name: true, email: true },
    });
    revalidatePath('/mudancas');
    return professor;
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'P2002'
    ) {
      throw new Error('Já existe um docente registado com esse email.');
    }
    throw error;
  }
}

/**
 * Associa um docente a todas as ocorrências de um turno no horário oficial.
 * A mudança de docente numa única ocorrência continua disponível através
 * das simulações ad-hoc.
 */
export async function assignProfessorToShiftAction(
  shiftId: string,
  professorId: string,
): Promise<{ updatedLessons: number }> {
  const mainSchedule = await getMainSchedule();
  const [shift, professor] = await Promise.all([
    prisma.shift.findFirst({
      where: {
        id: shiftId,
        lessons: { some: { scheduleId: mainSchedule.id } },
      },
    }),
    prisma.professor.findUnique({
      where: { id: professorId },
      select: { id: true },
    }),
  ]);

  if (!shift) throw new Error('O turno selecionado não pertence ao horário oficial.');
  if (!professor) throw new Error('O docente selecionado não existe.');

  const result = await prisma.lesson.updateMany({
    where: {
      scheduleId: mainSchedule.id,
      shiftId,
      professorId: null,
    },
    data: { professorId },
  });

  await evaluateScheduleRules(mainSchedule.id);
  refreshSchedulePages();
  return { updatedLessons: result.count };
}


/**
 * Atualiza o limite configurável da regra de duração consecutiva.
 * O motor de regras lê este valor da base de dados em cada avaliação.
 */
