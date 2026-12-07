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
    include: {
      shift: { include: { requiredFeatures: true } },
    },
  });
  if (!lesson) throw new Error('Aula não encontrada.');

  if (roomId) {
    if (!lesson.requiresRoom) {
      throw new Error('Esta aula está marcada como não necessitando de sala.');
    }

    const room = await prisma.room.findUnique({
      where: { id: roomId },
      include: { features: true },
    });
    if (!room) throw new Error('Sala não encontrada.');

    if (room.capacity < lesson.shift.enrolledStudents) {
      throw new Error(
        'A sala ' + room.name + ' tem capacidade para ' + room.capacity +
          ' alunos, mas o turno tem ' + lesson.shift.enrolledStudents + '.',
      );
    }

    const configuredFeatures = parseStringArray(lesson.requiredFeatures);
    const requiredFeatures = configuredFeatures.length > 0
      ? configuredFeatures
      : lesson.shift.requiredFeatures.map((feature) => feature.name);
    const availableFeatures = new Set(
      room.features.map((feature) => feature.name.trim().toLocaleLowerCase()),
    );
    const missingFeatures = requiredFeatures.filter(
      (feature) => !availableFeatures.has(feature.trim().toLocaleLowerCase()),
    );
    if (missingFeatures.length > 0) {
      throw new Error(
        'A sala não possui as características obrigatórias: ' + missingFeatures.join(', ') + '.',
      );
    }

    const configuredTypes = parseStringArray(lesson.requiredRoomTypes);
    const requiredTypes = configuredTypes.length > 0
      ? configuredTypes
      : lesson.shift.roomTypeReq ? [lesson.shift.roomTypeReq] : [];
    const isRequirementUnmapped = Boolean(
      lesson.roomRequest?.trim() &&
      requiredTypes.length === 0 &&
      requiredFeatures.length === 0,
    );
    if (isRequirementUnmapped && lesson.roomId !== roomId) {
      throw new Error(
        'O pedido de sala "' + lesson.roomRequest +
          '" ainda não está mapeado. Revê o requisito antes de escolher uma sala diferente.',
      );
    }

    const overlappingLesson = await prisma.lesson.findFirst({
      where: {
        scheduleId: lesson.scheduleId,
        id: { not: lesson.id },
        roomId,
        startTime: { lt: lesson.endTime },
        endTime: { gt: lesson.startTime },
      },
      select: { id: true },
    });
    if (overlappingLesson) {
      throw new Error('A sala já está ocupada por outra aula neste intervalo.');
    }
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
          className: shift.className,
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
          className: shift.className,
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
      room_requirement_unmapped: Boolean(
        lesson.requiresRoom &&
        lesson.roomRequest?.trim() &&
        parseStringArray(lesson.requiredRoomTypes).length === 0 &&
        !lesson.shift.roomTypeReq &&
        parseStringArray(lesson.requiredFeatures).length === 0 &&
        lesson.shift.requiredFeatures.length === 0
      ),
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


/**
 * Repara um cenário de desdobramento deslocando o grupo B por um único
 * desfasamento comum a todas as suas aulas recorrentes.
 *
 * O solver procura a alteração temporal mínima sem sobrepor docentes,
 * salas, turnos ou coortes de estudantes. Depois tenta otimizar as salas
 * do cenário; se o serviço de salas estiver indisponível, a alteração
 * temporal mantém-se e a resposta explica essa limitação.
 */
type ScenarioTimeOptimizationResult = {
  deltaMinutes: number;
  movedLessons: number;
  beforeViolations: number;
  afterViolations: number;
  roomOptimization: {
    status: string;
    assignedCount: number;
    unassignedCount: number;
    notRequiredCount: number;
    changedCount: number;
  } | null;
  roomOptimizationError: string | null;
};

async function optimizeScenarioTimeActionInternal(
  scheduleId: string,
  target: { splitShiftId?: string; lessonId?: string },
): Promise<ScenarioTimeOptimizationResult> {
  if (Boolean(target.splitShiftId) === Boolean(target.lessonId)) {
    throw new Error('Indica um grupo B ou uma aula específica para otimizar.');
  }

  const mainSchedule = await getMainSchedule();
  const scenario = await prisma.schedule.findFirst({
    where: {
      id: scheduleId,
      parentScheduleId: mainSchedule.id,
      isMain: false,
      scenarioType: target.splitShiftId ? 'SPLIT_SHIFT' : 'CHANGE_PROFESSOR',
    },
  });
  if (!scenario) {
    throw new Error('O cenário não existe ou não pertence ao horário oficial atual.');
  }

  let targetShiftParentId: string | null = null;
  let movableLessons: Prisma.LessonGetPayload<{
    include: {
      shift: {
        select: {
          id: true;
          className: true;
          parentShiftId: true;
        };
      };
    };
  }>[];

  if (target.splitShiftId) {
    const targetShift = await prisma.shift.findFirst({
      where: {
        id: target.splitShiftId,
        parentShiftId: { not: null },
        name: { endsWith: '-B' },
        lessons: { some: { scheduleId: scenario.id } },
      },
    });
    if (!targetShift) {
      throw new Error('O grupo B selecionado não pertence a este cenário.');
    }

    targetShiftParentId = targetShift.parentShiftId;
    movableLessons = await prisma.lesson.findMany({
      where: {
        scheduleId: scenario.id,
        shiftId: targetShift.id,
      },
      include: {
        shift: {
          select: {
            id: true,
            className: true,
            parentShiftId: true,
          },
        },
      },
      orderBy: { startTime: 'asc' },
    });
  } else {
    const targetLesson = await prisma.lesson.findFirst({
      where: {
        id: target.lessonId,
        scheduleId: scenario.id,
      },
      include: {
        shift: {
          select: {
            id: true,
            className: true,
            parentShiftId: true,
          },
        },
      },
    });
    if (!targetLesson) {
      throw new Error('A aula selecionada não pertence a este cenário.');
    }

    targetShiftParentId = targetLesson.shift.parentShiftId;
    movableLessons = [targetLesson];
  }
  if (movableLessons.length === 0) {
    throw new Error('Não existem aulas que possam ser deslocadas neste cenário.');
  }

  const targetIds = movableLessons.map((lesson) => lesson.id);
  const targetDatesByKey = new Map<string, Date>();
  const targetProfessorIds = new Set<string>();
  const targetRoomIds = new Set<string>();
  const targetShiftIds = new Set<string>();
  const targetClassNames = new Set<string>();

  for (const lesson of movableLessons) {
    targetDatesByKey.set(lesson.date.toISOString().slice(0, 10), lesson.date);
    if (lesson.professorId) targetProfessorIds.add(lesson.professorId);
    if (lesson.roomId) targetRoomIds.add(lesson.roomId);
    targetShiftIds.add(lesson.shiftId);

    for (const className of (lesson.shift.className ?? '').split(',')) {
      const normalised = className.trim().toLocaleLowerCase();
      if (normalised) targetClassNames.add(normalised);
    }
  }

  const relevantConditions: Prisma.LessonWhereInput[] = [];
  if (targetProfessorIds.size > 0) {
    relevantConditions.push({ professorId: { in: [...targetProfessorIds] } });
  }
  if (targetRoomIds.size > 0) {
    relevantConditions.push({ roomId: { in: [...targetRoomIds] } });
  }
  if (targetShiftIds.size > 0) {
    relevantConditions.push({ shiftId: { in: [...targetShiftIds] } });
  }
  for (const className of targetClassNames) {
    relevantConditions.push({
      shift: { className: { contains: className } },
    });
  }

  const possibleFixedLessons = relevantConditions.length > 0
    ? await prisma.lesson.findMany({
        where: {
          scheduleId: scenario.id,
          id: { notIn: targetIds },
          date: { in: [...targetDatesByKey.values()] },
          OR: relevantConditions,
        },
        include: {
          shift: {
            select: {
              id: true,
              className: true,
              parentShiftId: true,
            },
          },
        },
      })
    : [];

  // The SQL contains() filter is deliberately only a pre-filter. Compare
  // complete comma-separated cohort names here to avoid false matches
  // such as "MEI1" against "MEI10".
  const fixedLessons = possibleFixedLessons.filter((fixed) => {
    const fixedClassNames = new Set(
      (fixed.shift.className ?? '')
        .split(',')
        .map((name) => name.trim().toLocaleLowerCase())
        .filter(Boolean),
    );
    const sharesClass = [...targetClassNames].some((name) => fixedClassNames.has(name));
    const siblingSplitGroups =
      fixed.shift.parentShiftId !== null &&
      fixed.shift.parentShiftId === targetShiftParentId;

    return (
      (fixed.professorId !== null && targetProfessorIds.has(fixed.professorId)) ||
      (fixed.roomId !== null && targetRoomIds.has(fixed.roomId)) ||
      targetShiftIds.has(fixed.shiftId) ||
      (sharesClass && !siblingSplitGroups)
    );
  });

  const toSolverLesson = (lesson: (typeof movableLessons)[number]) => ({
    id: lesson.id,
    date_key: lesson.date.toISOString().slice(0, 10),
    start_time: lesson.startTime.getTime(),
    end_time: lesson.endTime.getTime(),
    shift_id: lesson.shiftId,
    professor_id: lesson.professorId,
    room_id: lesson.roomId,
    class_names: (lesson.shift.className ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean),
    parent_shift_id: lesson.shift.parentShiftId,
  });

  const fixedPayload = fixedLessons.map((lesson) => ({
    id: lesson.id,
    date_key: lesson.date.toISOString().slice(0, 10),
    start_time: lesson.startTime.getTime(),
    end_time: lesson.endTime.getTime(),
    shift_id: lesson.shiftId,
    professor_id: lesson.professorId,
    room_id: lesson.roomId,
    class_names: (lesson.shift.className ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean),
    parent_shift_id: lesson.shift.parentShiftId,
  }));

  const solverUrl = process.env.ROOM_SOLVER_URL?.replace(/\/$/, '');
  if (!solverUrl) {
    throw new Error('O serviço CP-SAT não está configurado. Define ROOM_SOLVER_URL e inicia o serviço em solver/.');
  }

  const beforeViolations = await prisma.violation.count({
    where: { scheduleId: scenario.id },
  });

  let response: Response;
  try {
    response = await fetch(solverUrl + '/solve/shift-time', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        movable_lessons: movableLessons.map(toSolverLesson),
        fixed_lessons: fixedPayload,
        min_delta_minutes: -480,
        max_delta_minutes: 480,
        step_minutes: 15,
        day_start_minute: 480,
        day_end_minute: 1320,
        max_time_seconds: 10,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erro de ligação desconhecido.';
    throw new Error('Não foi possível contactar o solver temporal: ' + message);
  }

  if (!response.ok) {
    const detail = await response.text();
    throw new Error('O solver temporal devolveu um erro: ' + detail.slice(0, 500));
  }

  const result = await response.json() as {
    status: string;
    delta_minutes: number | null;
    movable_lessons: number;
    assignments: { lesson_id: string; start_time: number; end_time: number }[];
  };

  if (
    result.status !== 'OPTIMAL' &&
    result.status !== 'FEASIBLE'
  ) {
    throw new Error(
      'Não foi encontrado um período comum que respeite os conflitos e os limites diários (' +
        result.status + ').',
    );
  }
  if (
    typeof result.delta_minutes !== 'number' ||
    !Array.isArray(result.assignments) ||
    result.assignments.length !== movableLessons.length
  ) {
    throw new Error('A resposta do solver temporal está incompleta.');
  }

  const originalById = new Map(movableLessons.map((lesson) => [lesson.id, lesson]));
  const updates: {
    lessonId: string;
    startTime: Date;
    endTime: Date;
  }[] = [];
  const seen = new Set<string>();

  for (const assignment of result.assignments) {
    const original = originalById.get(assignment.lesson_id);
    if (!original || seen.has(assignment.lesson_id)) {
      throw new Error('O solver temporal devolveu aulas desconhecidas ou duplicadas.');
    }
    seen.add(assignment.lesson_id);

    if (
      !Number.isFinite(assignment.start_time) ||
      !Number.isFinite(assignment.end_time) ||
      assignment.end_time - assignment.start_time !==
        original.endTime.getTime() - original.startTime.getTime() ||
      new Date(assignment.start_time).toISOString().slice(0, 10) !==
        original.date.toISOString().slice(0, 10)
    ) {
      throw new Error('O solver devolveu um intervalo temporal inválido para a aula ' + original.id + '.');
    }

    updates.push({
      lessonId: original.id,
      startTime: new Date(assignment.start_time),
      endTime: new Date(assignment.end_time),
    });
  }

  // Verify that the timetable did not change while the solver was working.
  const [currentMovableLessons, currentFixedLessons] = await Promise.all([
    prisma.lesson.findMany({
      where: { scheduleId: scenario.id, id: { in: targetIds } },
      select: { id: true, startTime: true, endTime: true, professorId: true, roomId: true },
    }),
    fixedLessons.length > 0
      ? prisma.lesson.findMany({
          where: {
            scheduleId: scenario.id,
            id: { in: fixedLessons.map((lesson) => lesson.id) },
          },
          select: { id: true, startTime: true, endTime: true, professorId: true, roomId: true },
        })
      : Promise.resolve([]),
  ]);

  const snapshotUnchanged =
    currentMovableLessons.length === movableLessons.length &&
    movableLessons.every((original) => {
      const current = currentMovableLessons.find((item) => item.id === original.id);
      return current &&
        current.startTime.getTime() === original.startTime.getTime() &&
        current.endTime.getTime() === original.endTime.getTime() &&
        current.professorId === original.professorId &&
        current.roomId === original.roomId;
    }) &&
    currentFixedLessons.length === fixedLessons.length &&
    fixedLessons.every((original) => {
      const current = currentFixedLessons.find((item) => item.id === original.id);
      return current &&
        current.startTime.getTime() === original.startTime.getTime() &&
        current.endTime.getTime() === original.endTime.getTime() &&
        current.professorId === original.professorId &&
        current.roomId === original.roomId;
    });

  if (!snapshotUnchanged) {
    throw new Error('O cenário foi alterado durante a otimização. Executa novamente para obter uma solução atualizada.');
  }

  // Validate the returned intervals independently before writing them.
  const updatedById = new Map(updates.map((item) => [item.lessonId, item]));
  const overlaps = (
    firstStart: number,
    firstEnd: number,
    secondStart: number,
    secondEnd: number,
  ) => firstStart < secondEnd && secondStart < firstEnd;
  const sharesResource = (
    first: (typeof movableLessons)[number],
    second: (typeof fixedLessons)[number],
  ) => {
    const firstClasses = new Set(
      (first.shift.className ?? '').split(',').map((name) => name.trim().toLocaleLowerCase()).filter(Boolean),
    );
    const secondClasses = (second.shift.className ?? '')
      .split(',').map((name) => name.trim().toLocaleLowerCase()).filter(Boolean);
    const siblingGroups =
      targetShiftParentId !== null &&
      second.shift.parentShiftId === targetShiftParentId;

    return (
      first.shiftId === second.shiftId ||
      (first.professorId !== null && first.professorId === second.professorId) ||
      (first.roomId !== null && first.roomId === second.roomId) ||
      (!siblingGroups && secondClasses.some((name) => firstClasses.has(name)))
    );
  };

  for (const moved of movableLessons) {
    const update = updatedById.get(moved.id)!;
    for (const fixed of fixedLessons) {
      if (moved.date.toISOString().slice(0, 10) !== fixed.date.toISOString().slice(0, 10)) continue;
      if (!sharesResource(moved, fixed)) continue;
      if (overlaps(
        update.startTime.getTime(),
        update.endTime.getTime(),
        fixed.startTime.getTime(),
        fixed.endTime.getTime(),
      )) {
        throw new Error('A resposta do solver contém uma sobreposição com a aula ' + fixed.id + '. Nenhuma alteração foi aplicada.');
      }
    }
  }

  await prisma.$transaction(async (transaction) => {
    const batchSize = 100;
    for (let index = 0; index < updates.length; index += batchSize) {
      const batch = updates.slice(index, index + batchSize);
      await Promise.all(batch.map((update) =>
        transaction.lesson.update({
          where: { id: update.lessonId },
          data: {
            startTime: update.startTime,
            endTime: update.endTime,
          },
        }),
      ));
    }
  }, { maxWait: 10_000, timeout: 120_000 });

  await evaluateScheduleRules(scenario.id);

  let roomOptimization: {
    status: string;
    assignedCount: number;
    unassignedCount: number;
    notRequiredCount: number;
    changedCount: number;
  } | null = null;
  let roomOptimizationError: string | null = null;

  try {
    roomOptimization = await optimizeRoomAllocationAction(scenario.id);
  } catch (error) {
    roomOptimizationError = error instanceof Error
      ? error.message
      : 'Não foi possível otimizar as salas deste cenário.';
  }

  await evaluateScheduleRules(scenario.id);
  const afterViolations = await prisma.violation.count({
    where: { scheduleId: scenario.id },
  });

  refreshSchedulePages();

  return {
    deltaMinutes: result.delta_minutes,
    movedLessons: updates.length,
    beforeViolations,
    afterViolations,
    roomOptimization,
    roomOptimizationError,
  };
}


export async function optimizeSplitShiftScenarioAction(
  scheduleId: string,
  splitShiftId: string,
): Promise<ScenarioTimeOptimizationResult> {
  return optimizeScenarioTimeActionInternal(scheduleId, { splitShiftId });
}

export async function optimizeScenarioLessonTimeAction(
  scheduleId: string,
  lessonId: string,
): Promise<ScenarioTimeOptimizationResult> {
  return optimizeScenarioTimeActionInternal(scheduleId, { lessonId });
}


/**
 * Regista um docente para permitir a associação manual quando o ficheiro
 * de horário de origem não disponibiliza a respetiva coluna.
 */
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
