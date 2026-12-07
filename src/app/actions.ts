'use server';

import { prisma } from '@/lib/prisma';
import { evaluateScheduleRules } from '@/lib/ruleEngine';
import { seedDatabase } from '@/lib/seed';
import { revalidatePath } from 'next/cache';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';

function parseStringArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

/** Revalida as páginas que apresentam informação sobre horários e violações. */
function refreshSchedulePages() {
  revalidatePath('/');
  revalidatePath('/horarios');
  revalidatePath('/regras');
  revalidatePath('/alocacao');
  revalidatePath('/mudancas');
  revalidatePath('/importar');
}

/** Ação para semear a base de dados com o cenário de teste inicial. */
export async function seedDataAction(): Promise<void> {
  await seedDatabase();
  refreshSchedulePages();
}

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
export async function allocateRoomAction(lessonId: string, roomId: string): Promise<void> {
  const lesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
    select: { scheduleId: true },
  });
  if (!lesson) throw new Error('Aula não encontrada.');
  if (roomId && !(await prisma.room.findUnique({ where: { id: roomId } }))) {
    throw new Error('Sala não encontrada.');
  }
  await prisma.lesson.update({
    where: { id: lessonId },
    data: { roomId: roomId || null },
  });
  await evaluateScheduleRules(lesson.scheduleId);
  refreshSchedulePages();
}

/** Obtém o horário oficial que serve de base às simulações. */
async function getMainSchedule() {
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
async function insertLessonsInBatches(
  transaction: Prisma.TransactionClient,
  rows: Prisma.LessonCreateManyInput[],
): Promise<void> {
  const batchSize = 500;
  for (let index = 0; index < rows.length; index += batchSize) {
    await transaction.lesson.createMany({
      data: rows.slice(index, index + batchSize),
    });
  }
}

/**
 * Requisito 8: cria um cenário independente com o desdobramento de um turno.
 * O horário oficial não é alterado. O segundo grupo começa no mesmo período,
 * sem sala atribuída, para que o motor de regras revele os conflitos por resolver.
 */
export async function splitShiftAction(shiftId: string): Promise<string> {
  const mainSchedule = await getMainSchedule();
  const [shift, sourceLessons] = await Promise.all([
    prisma.shift.findUnique({
      where: { id: shiftId },
      include: { course: true, requiredFeatures: true },
    }),
    prisma.lesson.findMany({
      where: { scheduleId: mainSchedule.id, shiftId },
      orderBy: { startTime: 'asc' },
    }),
  ]);
  if (!shift) throw new Error('Turno não encontrado.');
  if (sourceLessons.length === 0) {
    throw new Error('O turno selecionado não tem aulas no horário principal.');
  }
  if (shift.enrolledStudents < 2) {
    throw new Error('O turno precisa de pelo menos dois alunos para ser dividido.');
  }

  const studentsA = Math.ceil(shift.enrolledStudents / 2);
  const studentsB = shift.enrolledStudents - studentsA;
  const scenarioId = await prisma.$transaction(async (transaction) => {
    const scenario = await transaction.schedule.create({
      data: {
        name: 'Simulação de desdobramento — ' + shift.course.acronym + ' ' + shift.name,
        scenarioType: 'SPLIT_SHIFT',
        description: 'Cópia de "' + mainSchedule.name + '". O turno foi dividido em dois grupos de ' +
          studentsA + ' e ' + studentsB + ' alunos para avaliar o impacto da alteração.',
        parentScheduleId: mainSchedule.id,
        isMain: false,
      },
    });

    const requiredFeatures = {
      connect: shift.requiredFeatures.map((feature) => ({ id: feature.id })),
    };
    const [shiftA, shiftB] = await Promise.all([
      transaction.shift.create({
        data: {
          name: shift.name + '-A',
          type: shift.type,
          enrolledStudents: studentsA,
          roomTypeReq: shift.roomTypeReq,
          courseId: shift.courseId,
          parentShiftId: shift.id,
          requiredFeatures,
        },
      }),
      transaction.shift.create({
        data: {
          name: shift.name + '-B',
          type: shift.type,
          enrolledStudents: studentsB,
          roomTypeReq: shift.roomTypeReq,
          courseId: shift.courseId,
          parentShiftId: shift.id,
          requiredFeatures,
        },
      }),
    ]);

    const lessons = await transaction.lesson.findMany({
      where: { scheduleId: mainSchedule.id },
      orderBy: { startTime: 'asc' },
    });
    const copiedLessons: Prisma.LessonCreateManyInput[] = [];

    for (const lesson of lessons) {
      const isSelectedShift = lesson.shiftId === shift.id;
      copiedLessons.push({
        id: randomUUID(),
        date: lesson.date,
        startTime: lesson.startTime,
        endTime: lesson.endTime,
        scheduleId: scenario.id,
        shiftId: isSelectedShift ? shiftA.id : lesson.shiftId,
        roomId: lesson.roomId,
        professorId: lesson.professorId,
        roomRequest: lesson.roomRequest,
        requiredRoomTypes: lesson.requiredRoomTypes,
        requiredFeatures: lesson.requiredFeatures,
        requiresRoom: lesson.requiresRoom,
      });

      if (isSelectedShift) {
        copiedLessons.push({
          id: randomUUID(),
          date: lesson.date,
          startTime: lesson.startTime,
          endTime: lesson.endTime,
          scheduleId: scenario.id,
          shiftId: shiftB.id,
          roomId: null,
          professorId: lesson.professorId,
          roomRequest: lesson.roomRequest,
          requiredRoomTypes: lesson.requiredRoomTypes,
          requiredFeatures: lesson.requiredFeatures,
          requiresRoom: lesson.requiresRoom,
        });
      }
    }

    await insertLessonsInBatches(transaction, copiedLessons);
    return scenario.id;
  }, { maxWait: 10000, timeout: 60000 });
  await evaluateScheduleRules(scenarioId);
  refreshSchedulePages();
  return scenarioId;
}

/** Simula a mudança de docente numa cópia independente do horário oficial. */
export async function changeProfessorAction(
  lessonId: string,
  newProfessorId: string,
): Promise<string> {
  const mainSchedule = await getMainSchedule();
  const [selectedLesson, professor] = await Promise.all([
    prisma.lesson.findFirst({
      where: { id: lessonId, scheduleId: mainSchedule.id },
      include: { shift: { include: { course: true } } },
    }),
    prisma.professor.findUnique({ where: { id: newProfessorId } }),
  ]);
  if (!selectedLesson) throw new Error('Aula não encontrada no horário principal.');
  if (!professor) throw new Error('Docente selecionado não encontrado.');

  const scenarioId = await prisma.$transaction(async (transaction) => {
    const scenario = await transaction.schedule.create({
      data: {
        name: 'Simulação de mudança de docente — ' + selectedLesson.shift.course.acronym +
          ' ' + selectedLesson.shift.name,
        scenarioType: 'CHANGE_PROFESSOR',
        description: 'Cópia de "' + mainSchedule.name + '". A aula de ' +
          selectedLesson.shift.course.acronym + ' (' + selectedLesson.shift.name +
          ') foi atribuída a ' + professor.name + '.',
        parentScheduleId: mainSchedule.id,
        isMain: false,
      },
    });
    const lessons = await transaction.lesson.findMany({
      where: { scheduleId: mainSchedule.id },
      orderBy: { startTime: 'asc' },
    });
    const copiedLessons: Prisma.LessonCreateManyInput[] = lessons.map((lesson) => ({
      id: randomUUID(),
      date: lesson.date,
      startTime: lesson.startTime,
      endTime: lesson.endTime,
      scheduleId: scenario.id,
      shiftId: lesson.shiftId,
      roomId: lesson.roomId,
      professorId: lesson.id === lessonId ? newProfessorId : lesson.professorId,
      roomRequest: lesson.roomRequest,
      requiredRoomTypes: lesson.requiredRoomTypes,
      requiredFeatures: lesson.requiredFeatures,
      requiresRoom: lesson.requiresRoom,
    }));

    await insertLessonsInBatches(transaction, copiedLessons);
    return scenario.id;
  }, { maxWait: 10000, timeout: 60000 });
  await evaluateScheduleRules(scenarioId);
  refreshSchedulePages();
  return scenarioId;
}

/**
 * Executa o otimizador CP-SAT para atribuir salas a todas as aulas do horário oficial.
 * Atribuições são aplicadas apenas se a resposta corresponder à fotografia do horário
 * que foi enviada ao solver, evitando substituir alterações concorrentes.
 */
export async function optimizeRoomAllocationAction(scheduleId?: string): Promise<{
  status: string;
  assignedCount: number;
  unassignedCount: number;
  notRequiredCount: number;
  changedCount: number;
}> {
  const mainSchedule = await getMainSchedule();
  const schedule = !scheduleId || scheduleId === mainSchedule.id
    ? mainSchedule
    : await prisma.schedule.findFirst({
        where: {
          id: scheduleId,
          parentScheduleId: mainSchedule.id,
          isMain: false,
        },
      });

  if (!schedule) {
    throw new Error('Só é possível otimizar o horário oficial ou um cenário diretamente associado a ele.');
  }

  const solverUrl = process.env.ROOM_SOLVER_URL?.replace(/\/$/, '');

  if (!solverUrl) {
    throw new Error(
      'O serviço de otimização não está configurado. Define ROOM_SOLVER_URL e inicia o serviço em solver/.',
    );
  }

  const [lessons, rooms] = await Promise.all([
    prisma.lesson.findMany({
      where: { scheduleId: schedule.id },
      include: { shift: { include: { requiredFeatures: true } } },
      orderBy: { startTime: 'asc' },
    }),
    prisma.room.findMany({ include: { features: true } }),
  ]);

  if (lessons.length === 0) {
    return {
      status: 'EMPTY',
      assignedCount: 0,
      unassignedCount: 0,
      notRequiredCount: 0,
      changedCount: 0,
    };
  }

  const payload = {
    lessons: lessons.map((lesson) => ({
      id: lesson.id,
      start_time: lesson.startTime.getTime(),
      end_time: lesson.endTime.getTime(),
      enrolled_students: lesson.shift.enrolledStudents,
      required_room_types: (() => {
        const configured = parseStringArray(lesson.requiredRoomTypes);
        if (configured.length > 0) return configured;
        return lesson.shift.roomTypeReq ? [lesson.shift.roomTypeReq] : [];
      })(),
      required_features: (() => {
        const configured = parseStringArray(lesson.requiredFeatures);
        if (configured.length > 0) return configured;
        return lesson.shift.requiredFeatures.map((feature) => feature.name);
      })(),
      requires_room: lesson.requiresRoom,
      current_room_id: lesson.roomId,
    })),
    rooms: rooms.map((room) => ({
      id: room.id,
      name: room.name,
      capacity: room.capacity,
      type: room.type,
      features: room.features.map((feature) => feature.name),
    })),
    max_time_seconds: 30,
    num_search_workers: 8,
  };

  let solverResponse: Response;
  try {
    solverResponse = await fetch(solverUrl + '/solve/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: AbortSignal.timeout(45_000),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erro de ligação desconhecido.';
    throw new Error('Não foi possível contactar o serviço CP-SAT: ' + message);
  }

  if (!solverResponse.ok) {
    const detail = await solverResponse.text();
    throw new Error('O serviço de otimização devolveu um erro: ' + detail.slice(0, 500));
  }

  const result = await solverResponse.json() as {
    status: string;
    assigned_count: number;
    unassigned_count: number;
    not_required_count: number;
    assignments: { lesson_id: string; room_id: string | null; status: string; reason?: string | null }[];
  };

  if (result.status !== 'OPTIMAL' && result.status !== 'FEASIBLE') {
    throw new Error('O solver não encontrou uma solução utilizável (' + result.status + ').');
  }

  if (!Array.isArray(result.assignments) || result.assignments.length !== lessons.length) {
    throw new Error('A resposta do solver não contém uma atribuição para todas as aulas.');
  }

  const lessonsById = new Map(lessons.map((lesson) => [lesson.id, lesson]));
  const roomsById = new Map(rooms.map((room) => [room.id, room]));
  const seenLessonIds = new Set<string>();
  const updates: { lessonId: string; roomId: string | null }[] = [];

  for (const assignment of result.assignments) {
    const lesson = lessonsById.get(assignment.lesson_id);
    if (!lesson || seenLessonIds.has(assignment.lesson_id)) {
      throw new Error('O solver devolveu aulas desconhecidas ou duplicadas.');
    }
    seenLessonIds.add(assignment.lesson_id);

    if (assignment.room_id !== null) {
      const room = roomsById.get(assignment.room_id);
      if (!room) throw new Error('O solver devolveu uma sala inexistente.');

      const configuredFeatures = parseStringArray(lesson.requiredFeatures);
      const effectiveFeatures = configuredFeatures.length > 0
        ? configuredFeatures
        : lesson.shift.requiredFeatures.map((feature) => feature.name);
      const requiredFeatures = new Set(
        effectiveFeatures.map((feature) => feature.trim().toLocaleLowerCase()),
      );
      const availableFeatures = new Set(
        room.features.map((feature) => feature.name.trim().toLocaleLowerCase()),
      );
      const hasAllFeatures = [...requiredFeatures].every((feature) => availableFeatures.has(feature));

      if (
        room.capacity < lesson.shift.enrolledStudents ||
        !hasAllFeatures
      ) {
        throw new Error('O solver devolveu uma sala incompatível com a aula ' + lesson.id + '.');
      }
    }

    updates.push({ lessonId: assignment.lesson_id, roomId: assignment.room_id });
  }

  // Confirma que os dados relevantes não foram alterados enquanto o solver trabalhava.
  const [currentLessons, currentRooms] = await Promise.all([
    prisma.lesson.findMany({
      where: { scheduleId: schedule.id },
      include: {
        shift: {
          select: {
            enrolledStudents: true,
            roomTypeReq: true,
            requiredFeatures: { select: { name: true } },
          },
        },
      },
    }),
    prisma.room.findMany({ include: { features: { select: { name: true } } } }),
  ]);

  const normaliseNames = (names: string[]) =>
    names.map((name) => name.trim().toLocaleLowerCase()).sort();

  const snapshot = new Map(lessons.map((lesson) => [
    lesson.id,
    {
      roomId: lesson.roomId,
      startTime: lesson.startTime.getTime(),
      endTime: lesson.endTime.getTime(),
      enrolledStudents: lesson.shift.enrolledStudents,
      roomTypeReq: lesson.shift.roomTypeReq,
      roomRequest: lesson.roomRequest,
      requiredRoomTypes: normaliseNames(parseStringArray(lesson.requiredRoomTypes)),
      lessonRequiredFeatures: normaliseNames(parseStringArray(lesson.requiredFeatures)),
      requiresRoom: lesson.requiresRoom,
      requiredFeatures: normaliseNames(
        lesson.shift.requiredFeatures.map((feature) => feature.name),
      ),
    },
  ]));

  const snapshotRooms = new Map(rooms.map((room) => [
    room.id,
    {
      capacity: room.capacity,
      type: room.type.trim().toLocaleLowerCase(),
      features: normaliseNames(room.features.map((feature) => feature.name)),
    },
  ]));

  const lessonsChanged =
    currentLessons.length !== lessons.length ||
    currentLessons.some((lesson) => {
      const original = snapshot.get(lesson.id);
      if (!original) return true;

      const requiredFeatures = normaliseNames(
        lesson.shift.requiredFeatures.map((feature) => feature.name),
      );
      return original.roomId !== lesson.roomId ||
        original.startTime !== lesson.startTime.getTime() ||
        original.endTime !== lesson.endTime.getTime() ||
        original.enrolledStudents !== lesson.shift.enrolledStudents ||
        original.roomTypeReq !== lesson.shift.roomTypeReq ||
        original.roomRequest !== lesson.roomRequest ||
        JSON.stringify(original.requiredRoomTypes) !==
          JSON.stringify(normaliseNames(parseStringArray(lesson.requiredRoomTypes))) ||
        JSON.stringify(original.lessonRequiredFeatures) !==
          JSON.stringify(normaliseNames(parseStringArray(lesson.requiredFeatures))) ||
        original.requiresRoom !== lesson.requiresRoom ||
        JSON.stringify(original.requiredFeatures) !== JSON.stringify(requiredFeatures);
    });

  const roomsChanged =
    currentRooms.length !== rooms.length ||
    currentRooms.some((room) => {
      const original = snapshotRooms.get(room.id);
      if (!original) return true;

      const features = normaliseNames(room.features.map((feature) => feature.name));
      return original.capacity !== room.capacity ||
        original.type !== room.type.trim().toLocaleLowerCase() ||
        JSON.stringify(original.features) !== JSON.stringify(features);
    });

  if (lessonsChanged || roomsChanged) {
    throw new Error('Os dados do horário ou das salas foram alterados durante a otimização. Executa novamente para obter uma solução atualizada.');
  }

  // Verificação independente de segurança: a resposta não pode atribuir
  // a mesma sala a aulas que se sobrepõem.
  const assignmentsByRoom = new Map<string, typeof lessons>();
  for (const update of updates) {
    if (!update.roomId) continue;
    const lesson = lessonsById.get(update.lessonId);
    if (!lesson) throw new Error('A resposta do solver referencia uma aula desconhecida.');

    const roomLessons = assignmentsByRoom.get(update.roomId) ?? [];
    roomLessons.push(lesson);
    assignmentsByRoom.set(update.roomId, roomLessons);
  }

  for (const [roomId, roomLessons] of assignmentsByRoom) {
    roomLessons.sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
    let latestEnd = Number.NEGATIVE_INFINITY;

    for (const lesson of roomLessons) {
      if (lesson.startTime.getTime() < latestEnd) {
        throw new Error('A solução do solver contém sobreposição na sala ' + roomId + '. Nenhuma alteração foi aplicada.');
      }
      latestEnd = Math.max(latestEnd, lesson.endTime.getTime());
    }
  }

  const changedUpdates = updates.filter(
    (update) => snapshot.get(update.lessonId)?.roomId !== update.roomId,
  );

  if (changedUpdates.length > 0) {
    await prisma.$transaction(async (transaction) => {
      const batchSize = 100;
      for (let index = 0; index < changedUpdates.length; index += batchSize) {
        const batch = changedUpdates.slice(index, index + batchSize);
        await Promise.all(batch.map((update) =>
          transaction.lesson.update({
            where: { id: update.lessonId },
            data: { roomId: update.roomId },
          }),
        ));
      }
    }, { maxWait: 10_000, timeout: 120_000 });
  }

  await evaluateScheduleRules(schedule.id);
  refreshSchedulePages();

  return {
    status: result.status,
    assignedCount: updates.filter((update) => update.roomId !== null).length,
    unassignedCount: updates.filter((update) =>
      update.roomId === null && lessonsById.get(update.lessonId)?.requiresRoom,
    ).length,
    notRequiredCount: lessons.filter((lesson) => !lesson.requiresRoom).length,
    changedCount: changedUpdates.length,
  };
}


/**
 * Devolve apenas as aulas do turno selecionado no horário oficial.
 * Evita enviar o horário completo (que pode conter dezenas de milhares de registos)
 * para o componente de simulação no browser.
 */
export async function getLessonsForShiftAction(shiftId: string): Promise<{
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  courseAcronym: string;
  shiftName: string;
  currentProfessorId: string | null;
  currentProfessorName: string | null;
}[]> {
  const mainSchedule = await getMainSchedule();
  const shift = await prisma.shift.findFirst({
    where: {
      id: shiftId,
      lessons: { some: { scheduleId: mainSchedule.id } },
    },
  });
  if (!shift) throw new Error('O turno selecionado não pertence ao horário oficial.');

  const lessons = await prisma.lesson.findMany({
    where: { scheduleId: mainSchedule.id, shiftId },
    include: {
      shift: { include: { course: true } },
      professor: true,
    },
    orderBy: { startTime: 'asc' },
  });

  return lessons.map((lesson) => ({
    id: lesson.id,
    date: lesson.date.toISOString(),
    startTime: lesson.startTime.toISOString(),
    endTime: lesson.endTime.toISOString(),
    courseAcronym: lesson.shift.course.acronym,
    shiftName: lesson.shift.name,
    currentProfessorId: lesson.professorId,
    currentProfessorName: lesson.professor?.name ?? null,
  }));
}

/**
 * Pré-avalia conflitos com o novo docente, consultando apenas aulas simultâneas.
 */
export async function previewProfessorConflictAction(
  lessonId: string,
  newProfessorId: string,
): Promise<{
  conflicts: {
    courseAcronym: string;
    shiftName: string;
    startTime: string;
    endTime: string;
  }[];
}> {
  const mainSchedule = await getMainSchedule();
  const [selectedLesson, professor] = await Promise.all([
    prisma.lesson.findFirst({
      where: { id: lessonId, scheduleId: mainSchedule.id },
    }),
    prisma.professor.findUnique({ where: { id: newProfessorId } }),
  ]);

  if (!selectedLesson) throw new Error('Aula não encontrada no horário oficial.');
  if (!professor) throw new Error('Docente selecionado não encontrado.');

  const overlappingLessons = await prisma.lesson.findMany({
    where: {
      scheduleId: mainSchedule.id,
      id: { not: lessonId },
      professorId: newProfessorId,
      startTime: { lt: selectedLesson.endTime },
      endTime: { gt: selectedLesson.startTime },
    },
    include: { shift: { include: { course: true } } },
    orderBy: { startTime: 'asc' },
  });

  return {
    conflicts: overlappingLessons.map((lesson) => ({
      courseAcronym: lesson.shift.course.acronym,
      shiftName: lesson.shift.name,
      startTime: lesson.startTime.toISOString(),
      endTime: lesson.endTime.toISOString(),
    })),
  };
}
