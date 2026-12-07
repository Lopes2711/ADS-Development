import assert from 'node:assert/strict';
import { prisma } from '../../src/lib/prisma';

async function main(): Promise<void> {
  const scheduleName = 'Horário de Exemplo (CSV — 2022)';
  const scheduleCount = await prisma.schedule.count({
    where: { name: scheduleName },
  });
  assert.equal(scheduleCount, 1, 'A segunda importação não deve duplicar o horário.');

  const schedule = await prisma.schedule.findFirst({
    where: { name: scheduleName },
  });
  assert.ok(schedule, 'O horário importado tem de existir.');
  assert.equal(schedule.isMain, true, 'O horário importado deve ser o horário principal.');

  const lessons = await prisma.lesson.findMany({
    where: { scheduleId: schedule.id },
    include: {
      shift: { include: { course: true } },
      room: { include: { features: true } },
    },
  });
  assert.equal(lessons.length, 7, 'As sete linhas com data válida devem ser importadas.');

  const engineeringLessons = lessons.filter(
    (lesson) => lesson.shift.course.name === 'Engenharia de Software',
  );
  assert.equal(engineeringLessons.length, 2);
  assert.ok(engineeringLessons.every((lesson) => lesson.shift.className === 'MEI1'));

  const courseCodes = JSON.parse(
    engineeringLessons[0].shift.course.courseCodes ?? '[]',
  ) as string[];
  assert.deepEqual(courseCodes, ['MDS', 'MEI']);

  const noRoomLesson = lessons.find(
    (lesson) => lesson.shift.course.name === 'Projeto',
  );
  assert.ok(noRoomLesson);
  assert.equal(noRoomLesson.requiresRoom, false);
  assert.ok(noRoomLesson.roomId, 'A sala indicada na fonte deve ser preservada.');

  const missingRoomLesson = lessons.find(
    (lesson) => lesson.shift.course.name === 'Sistemas Operativos',
  );
  assert.ok(missingRoomLesson);
  assert.equal(missingRoomLesson.requiresRoom, true);
  assert.equal(missingRoomLesson.roomId, null);

  const unmappedRequestLesson = lessons.find(
    (lesson) => lesson.shift.course.name === 'Instalações Especiais',
  );
  assert.ok(unmappedRequestLesson);
  assert.equal(unmappedRequestLesson.requiresRoom, true);
  assert.equal(unmappedRequestLesson.roomId, null);
  assert.equal(unmappedRequestLesson.roomRequest, 'Sala para captação');

  const noRoomWithInformationalRoom = lessons.find(
    (lesson) => lesson.shift.course.name === 'Sem Requisito de Sala',
  );
  assert.ok(noRoomWithInformationalRoom);
  assert.equal(noRoomWithInformationalRoom.requiresRoom, false);
  assert.ok(noRoomWithInformationalRoom.roomId);

  const tinyInformationalRoom = await prisma.room.findUnique({
    where: { name: 'TINY-INFO' },
  });
  assert.ok(tinyInformationalRoom);
  assert.equal(tinyInformationalRoom.capacity, 2);

  const noRoomCapacityViolations = await prisma.violation.count({
    where: {
      scheduleId: schedule.id,
      lessonId: noRoomWithInformationalRoom.id,
      ruleCode: 'ROOM_CAPACITY',
    },
  });
  assert.equal(
    noRoomCapacityViolations,
    0,
    'Uma aula marcada como não necessitando de sala não deve gerar erros de capacidade.',
  );

  const placeholderRoom = await prisma.room.findUnique({
    where: { name: '0S08' },
    include: { features: true },
  });
  assert.ok(placeholderRoom, 'A sala usada no horário e ausente do catálogo deve ser criada como referência.');
  assert.equal(placeholderRoom.capacity, 18);
  assert.equal(placeholderRoom.type, 'Laboratório');
  assert.ok(placeholderRoom.features.some((feature) => feature.name === 'BYOD'));

  const missingRoomViolations = await prisma.violation.count({
    where: {
      scheduleId: schedule.id,
      ruleCode: 'MISSING_ROOM',
    },
  });
  assert.equal(missingRoomViolations, 2);

  const unmappedRequirementViolations = await prisma.violation.count({
    where: {
      scheduleId: schedule.id,
      lessonId: unmappedRequestLesson.id,
      ruleCode: 'ROOM_REQUIREMENT_UNMAPPED',
    },
  });
  assert.equal(unmappedRequirementViolations, 1);

  const consecutiveViolations = await prisma.violation.count({
    where: {
      scheduleId: schedule.id,
      ruleCode: 'MAX_3H_CONSECUTIVAS',
    },
  });
  assert.equal(consecutiveViolations, 1);

  const professorAssignments = await prisma.lesson.count({
    where: {
      scheduleId: schedule.id,
      professorId: { not: null },
    },
  });
  assert.equal(
    professorAssignments,
    0,
    'Não se devem inventar docentes quando a fonte não os contém.',
  );

  const importedCourses = await prisma.course.count({
    where: { acronym: { startsWith: 'CSVUC_' } },
  });
  assert.equal(importedCourses, 6, 'A reimportação não deve duplicar unidades curriculares.');

  const importedShifts = await prisma.shift.count({
    where: {
      course: { acronym: { startsWith: 'CSVUC_' } },
      parentShiftId: null,
    },
  });
  assert.equal(importedShifts, 7, 'A reimportação não deve duplicar turnos.');

  process.stdout.write('Timetable importer smoke test passed.\n');
}

main()
  .catch((error: unknown) => {
    process.stderr.write(
      'Importer smoke test failed: ' +
        (error instanceof Error ? error.stack ?? error.message : String(error)) +
        '\n',
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
