'use server';

import { prisma } from '@/lib/prisma';
import { evaluateScheduleRules } from '@/lib/ruleEngine';
import { getMainSchedule, refreshSchedulePages } from './shared';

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
