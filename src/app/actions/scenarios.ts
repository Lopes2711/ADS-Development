'use server';

import { prisma } from '@/lib/prisma';
import { evaluateScheduleRules } from '@/lib/ruleEngine';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { getMainSchedule, refreshSchedulePages } from './shared';
import { optimizeRoomAllocationAction } from './rooms';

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
