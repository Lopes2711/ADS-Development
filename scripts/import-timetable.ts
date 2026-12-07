import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '../src/lib/prisma';
import { evaluateScheduleRules } from '../src/lib/ruleEngine';
import { parseSemicolonCsv } from './csv';

const SCHEDULE_NAME = 'Horário de Exemplo (CSV — 2022)';
const ROOM_FEATURE_METADATA = new Set([
  'Nº características',
  'Horário sala visível portal público',
]);

const REQUIRED_TIMETABLE_HEADERS = [
  'Curso',
  'Unidade de execução',
  'Turno',
  'Turma',
  'Inscritos no turno',
  'Início',
  'Fim',
  'Dia',
  'Características da sala pedida para a aula',
  'Sala da aula',
  'Lotação',
  'Características reais da sala',
];

const REQUIRED_ROOM_HEADERS = [
  'Edifício',
  'Nome sala',
  'Capacidade Normal',
  'Capacidade Exame',
];

interface RoomRequirement {
  requiresRoom: boolean;
  roomTypes: string[];
  features: string[];
}

interface ValidLessonRow {
  id: string;
  sourceLine: number;
  date: Date;
  startTime: Date;
  endTime: Date;
  courseName: string;
  shiftName: string;
  roomName: string | null;
  enrolledStudents: number;
  roomRequest: string;
  requirement: RoomRequirement;
}

function argumentValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index >= 0) return process.argv[index + 1];

  const prefix = name + '=';
  const assigned = process.argv.find((argument) => argument.startsWith(prefix));
  return assigned?.slice(prefix.length);
}

function showHelp(): void {
  process.stdout.write(
    'Importa os CSVs de horários e salas para a BD SQLite.\n\n' +
    'Uso:\n' +
    '  npm run import:timetable -- --timetable "caminho/horario.csv" --rooms "caminho/salas.csv"\n\n' +
    'A importação cria o horário oficial "' + SCHEDULE_NAME + '".\n',
  );
}

function requiredHeaders(
  records: Record<string, string>[],
  expected: string[],
  fileName: string,
): void {
  const actual = new Set(Object.keys(records[0] ?? {}));
  const missing = expected.filter((header) => !actual.has(header));
  if (missing.length > 0) {
    throw new Error(
      'O ficheiro ' + fileName + ' não contém as colunas obrigatórias: ' +
        missing.join(', '),
    );
  }
}

function parseInteger(value: string, field: string, line: number): number {
  const number = Number(value.trim());
  if (!Number.isInteger(number) || number < 0) {
    throw new Error(
      'Valor inválido em "' + field + '" na linha ' + line + ': ' + JSON.stringify(value),
    );
  }
  return number;
}

function parseDateAndTime(dateValue: string, timeValue: string, field: string, line: number): Date {
  const dateParts = dateValue.split('/').map(Number);
  const timeParts = timeValue.split(':').map(Number);

  if (
    dateParts.length !== 3 ||
    timeParts.length < 2 ||
    dateParts.some((part) => !Number.isInteger(part)) ||
    timeParts.slice(0, 3).some((part) => !Number.isInteger(part))
  ) {
    throw new Error(
      'Data/hora inválida na linha ' + line + ' (' + field + '): ' +
        dateValue + ' ' + timeValue,
    );
  }

  const [day, month, year] = dateParts;
  const [hour, minute, second = 0] = timeParts;

  if (
    month < 1 || month > 12 ||
    day < 1 || day > 31 ||
    hour < 0 || hour > 23 ||
    minute < 0 || minute > 59 ||
    second < 0 || second > 59
  ) {
    throw new Error(
      'Data/hora fora dos limites na linha ' + line + ' (' + field + ').',
    );
  }

  // Os horários de origem são horas locais da instituição, sem fuso horário.
  // São armazenados como UTC "naive" para que 09:00 continue a ser 09:00
  // independentemente do fuso horário da máquina onde a aplicação corre.
  const result = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    result.getUTCFullYear() !== year ||
    result.getUTCMonth() !== month - 1 ||
    result.getUTCDate() !== day
  ) {
    throw new Error('Data inexistente na linha ' + line + '.');
  }
  return result;
}

function parseRoomRequirement(rawValue: string, knownFeatures: Set<string>): RoomRequirement {
  const raw = rawValue.trim();

  if (raw === 'Não necessita de sala') {
    return { requiresRoom: false, roomTypes: [], features: [] };
  }

  if (raw === 'Sala/anfiteatro aulas') {
    return { requiresRoom: true, roomTypes: ['Normal', 'Anfiteatro'], features: [] };
  }

  if (raw === 'Lab ISTA') {
    return { requiresRoom: true, roomTypes: ['Laboratório'], features: [] };
  }

  if (raw === 'Anfiteatro aulas') {
    return { requiresRoom: true, roomTypes: ['Anfiteatro'], features: [raw] };
  }

  if (raw.startsWith('Laboratório')) {
    return {
      requiresRoom: true,
      roomTypes: ['Laboratório'],
      features: knownFeatures.has(raw) ? [raw] : [],
    };
  }

  if (knownFeatures.has(raw)) {
    return { requiresRoom: true, roomTypes: [], features: [raw] };
  }

  return { requiresRoom: true, roomTypes: [], features: [] };
}

function roomTypeFromFeatures(features: string[]): string {
  const featureSet = new Set(features);

  if (features.some((feature) => feature.startsWith('Laboratório'))) return 'Laboratório';
  if (featureSet.has('Anfiteatro aulas')) return 'Anfiteatro';

  // These are classroom capabilities rather than separate physical room types.
  // Their exact requirements are retained on Lesson.requiredFeatures.
  if (
    featureSet.has('Sala de Aulas normal') ||
    featureSet.has('Sala Aulas Mestrado') ||
    featureSet.has('Sala Aulas Mestrado Plus') ||
    featureSet.has('Sala de Arquitectura')
  ) {
    return 'Normal';
  }

  if (featureSet.has('Sala Reunião')) return 'Reunião';
  if (featureSet.has('Sala Provas')) return 'Provas';
  return 'Outro';
}

function acronymForCourse(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);

  const hash = createHash('sha1').update(name, 'utf8').digest('hex').slice(0, 7).toUpperCase();
  return 'CSVUC_' + (slug || 'UC') + '_' + hash;
}

function shiftTypeFromName(name: string): string | null {
  const match = name.match(/(TP|PL|T|S)\d{2}$/);
  return match?.[1] ?? null;
}

function roomFeaturesFromRow(
  row: Record<string, string>,
  featureColumns: string[],
): string[] {
  return featureColumns.filter((feature) => (row[feature] ?? '').trim().toUpperCase() === 'X');
}

async function ensureRules(): Promise<void> {
  const rules = [
    {
      code: 'MAX_3H_CONSECUTIVAS',
      name: 'Duração Máxima de 3 Horas Consecutivas',
      description: 'Não devem existir blocos consecutivos do mesmo turno com duração superior a 3 horas no mesmo dia.',
      severity: 'ERRO',
      parameters: JSON.stringify({ maxDurationMinutes: 180 }),
    },
    {
      code: 'PROFESSOR_OVERLAP',
      name: 'Sem Sobreposição de Docentes',
      description: 'Um professor não pode lecionar duas aulas no mesmo intervalo de tempo.',
      severity: 'ERRO',
    },
    {
      code: 'SHIFT_OVERLAP',
      name: 'Sem Sobreposição de Turnos',
      description: 'Uma turma/turno não pode ter aulas coincidentes no mesmo horário.',
      severity: 'ERRO',
    },
    {
      code: 'CLASS_OVERLAP',
      name: 'Sem Sobreposição da Turma',
      description: 'Uma turma/coorte de estudantes não pode ter aulas coincidentes no mesmo horário.',
      severity: 'ERRO',
    },
    {
      code: 'ROOM_OVERLAP',
      name: 'Sem Sobreposição de Salas',
      description: 'Uma sala não pode estar atribuída a duas aulas no mesmo intervalo de tempo.',
      severity: 'ERRO',
    },
    {
      code: 'ROOM_CAPACITY',
      name: 'Lotação Suficiente da Sala',
      description: 'A lotação da sala deve ser igual ou superior ao número de alunos inscritos no turno.',
      severity: 'ERRO',
    },
    {
      code: 'ROOM_TYPE',
      name: 'Conformidade do Tipo de Sala',
      description: 'A sala deve corresponder a um dos tipos aceites pela aula.',
      severity: 'AVISO',
    },
    {
      code: 'ROOM_FEATURE_MISSING',
      name: 'Características Obrigatórias da Sala',
      description: 'A sala deve possuir todas as características e equipamentos obrigatórios para a aula.',
      severity: 'ERRO',
    },
    {
      code: 'ROOM_REQUIREMENT_UNMAPPED',
      name: 'Pedido de Sala por Rever',
      description: 'O pedido original de sala não foi mapeado para um tipo ou característica reconhecida.',
      severity: 'AVISO',
    },
    {
      code: 'MISSING_ROOM',
      name: 'Sala Não Atribuída',
      description: 'Aula que necessita de sala mas ainda não tem nenhuma atribuída.',
      severity: 'AVISO',
    },
  ];

  for (const rule of rules) {
    const existing = await prisma.rule.findUnique({ where: { code: rule.code } });
    if (!existing) {
      await prisma.rule.create({
        data: {
          ...rule,
          isActive: true,
        },
      });
    }
  }
}

async function deletePreviousImport(): Promise<void> {
  const oldSchedules = await prisma.schedule.findMany({
    where: { name: SCHEDULE_NAME },
    select: { id: true },
  });
  const oldScheduleIds = oldSchedules.map((schedule) => schedule.id);

  if (oldScheduleIds.length > 0) {
    await prisma.schedule.deleteMany({
      where: { parentScheduleId: { in: oldScheduleIds } },
    });
    await prisma.schedule.deleteMany({
      where: { id: { in: oldScheduleIds } },
    });
  }

  // Course and shift records are synchronised below using stable import keys.
  // They are not deleted here, so other schedules that reference them are preserved.
}

async function main(): Promise<void> {
  const timetablePath = argumentValue('--timetable');
  const roomsPath = argumentValue('--rooms');

  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    showHelp();
    return;
  }
  if (!timetablePath || !roomsPath) {
    showHelp();
    throw new Error('Indica os dois caminhos com --timetable e --rooms.');
  }

  const timetableFile = resolve(timetablePath);
  const roomsFile = resolve(roomsPath);

  process.stdout.write('A ler ' + basename(timetableFile) + ' e ' + basename(roomsFile) + '…\n');

  const [timetableText, roomsText] = await Promise.all([
    readFile(timetableFile, 'utf8'),
    readFile(roomsFile, 'utf8'),
  ]);
  const timetableRows = parseSemicolonCsv(timetableText);
  const roomRows = parseSemicolonCsv(roomsText);

  requiredHeaders(timetableRows, REQUIRED_TIMETABLE_HEADERS, basename(timetableFile));
  requiredHeaders(roomRows, REQUIRED_ROOM_HEADERS, basename(roomsFile));

  const roomFeatureColumns = Object.keys(roomRows[0]).filter(
    (header) =>
      !['Edifício', 'Nome sala', 'Capacidade Normal', 'Capacidade Exame'].includes(header) &&
      !ROOM_FEATURE_METADATA.has(header),
  );
  const roomFeatureSet = new Set(roomFeatureColumns);

  const sourceRows = timetableRows;
  const validRows: ValidLessonRow[] = [];
  let skippedMissingDate = 0;
  let skippedInvalidTime = 0;
  let roomRequiredButMissing = 0;
  let noRoomRequired = 0;
  let noRoomRequiredButAssigned = 0;
  const unknownRoomRequests = new Set<string>();

  const courseInfo = new Map<string, Set<string>>();
  const shiftInfo = new Map<string, {
    courseName: string;
    name: string;
    className: string | null;
    type: string | null;
    enrolledStudents: number;
  }>();

  for (let index = 0; index < sourceRows.length; index += 1) {
    const row = sourceRows[index];
    const line = index + 2;
    const courseName = row['Unidade de execução'].trim();
    const shiftName = row['Turno'].trim();
    const courseCodes = row['Curso'].split(',').map((code) => code.trim()).filter(Boolean);

    if (!courseName || !shiftName) {
      throw new Error('Unidade curricular ou turno vazio na linha ' + line + '.');
    }

    const codes = courseInfo.get(courseName) ?? new Set<string>();
    for (const code of courseCodes) codes.add(code);
    courseInfo.set(courseName, codes);

    const enrolledStudents = parseInteger(row['Inscritos no turno'], 'Inscritos no turno', line);
    const shiftKey = courseName + '\u0000' + shiftName;
    const existingShift = shiftInfo.get(shiftKey);
    const className = row['Turma'].trim() || null;

    if (
      existingShift &&
      (existingShift.enrolledStudents !== enrolledStudents ||
        existingShift.className !== className)
    ) {
      throw new Error(
        'Os dados do turno ' + shiftName + ' variam entre linhas do CSV (linha ' + line + ').',
      );
    }

    if (!existingShift) {
      shiftInfo.set(shiftKey, {
        courseName,
        name: shiftName,
        className,
        type: shiftTypeFromName(shiftName),
        enrolledStudents,
      });
    }

    const dateValue = row['Dia'].trim();
    if (!dateValue) {
      skippedMissingDate += 1;
      continue;
    }

    let startTime: Date;
    let endTime: Date;
    try {
      startTime = parseDateAndTime(dateValue, row['Início'], 'Início', line);
      endTime = parseDateAndTime(dateValue, row['Fim'], 'Fim', line);
    } catch (error) {
      skippedInvalidTime += 1;
      process.stderr.write(
        'Aviso: linha ' + line + ' ignorada: ' +
          (error instanceof Error ? error.message : String(error)) + '\n',
      );
      continue;
    }

    if (endTime.getTime() <= startTime.getTime()) {
      skippedInvalidTime += 1;
      process.stderr.write('Aviso: fim anterior/inválido na linha ' + line + '; registo ignorado.\n');
      continue;
    }

    const roomRequest = row['Características da sala pedida para a aula'].trim();
    const requirement = parseRoomRequirement(roomRequest, roomFeatureSet);
    if (roomRequest && requirement.features.length === 0 &&
        requirement.roomTypes.length === 0 && requirement.requiresRoom &&
        roomRequest !== 'Sala/anfiteatro aulas') {
      unknownRoomRequests.add(roomRequest);
    }

    if (!requirement.requiresRoom) {
      noRoomRequired += 1;
      if (row['Sala da aula'].trim()) noRoomRequiredButAssigned += 1;
    } else if (!row['Sala da aula'].trim()) {
      roomRequiredButMissing += 1;
    }

    validRows.push({
      id: randomUUID(),
      sourceLine: line,
      date: new Date(Date.UTC(
        startTime.getUTCFullYear(),
        startTime.getUTCMonth(),
        startTime.getUTCDate(),
      )),
      startTime,
      endTime,
      courseName,
      shiftName,
      roomName: row['Sala da aula'].trim() || null,
      enrolledStudents,
      roomRequest,
      requirement,
    });
  }

  if (validRows.length === 0) {
    throw new Error('Não existem aulas com uma data e um intervalo temporal válidos no CSV.');
  }

  // Build deterministic course and shift IDs so that the importer can recreate
  // the same dataset cleanly without relying on auto-generated database IDs.
  const courseEntries = [...courseInfo.entries()].sort(([a], [b]) => a.localeCompare(b, 'pt'));
  const usedAcronyms = new Set<string>();
  const courseData = courseEntries.map(([name, codes]) => {
    let acronym = acronymForCourse(name);
    let suffix = 2;
    while (usedAcronyms.has(acronym)) {
      acronym = acronymForCourse(name) + '_' + suffix;
      suffix += 1;
    }
    usedAcronyms.add(acronym);
    return {
      id: randomUUID(),
      name,
      acronym,
      courseCodes: JSON.stringify([...codes].sort()),
    };
  });

  const existingCourses = await prisma.course.findMany({
    where: { acronym: { in: courseData.map((course) => course.acronym) } },
  });
  const existingCourseByAcronym = new Map(
    existingCourses.map((course) => [course.acronym, course]),
  );
  const courseIds = new Map<string, string>();
  const coursesToCreate = [];

  for (const course of courseData) {
    const existing = existingCourseByAcronym.get(course.acronym);
    const id = existing?.id ?? course.id;
    courseIds.set(course.name, id);

    if (!existing) {
      coursesToCreate.push(course);
    } else if (
      existing.name !== course.name ||
      existing.courseCodes !== course.courseCodes
    ) {
      await prisma.course.update({
        where: { id: existing.id },
        data: { name: course.name, courseCodes: course.courseCodes },
      });
    }
  }

  if (coursesToCreate.length > 0) {
    await prisma.course.createMany({ data: coursesToCreate });
  }

  const shiftEntries = [...shiftInfo.values()].sort((a, b) =>
    (a.courseName + a.name).localeCompare(b.courseName + b.name, 'pt'),
  );
  const shiftIds = new Map<string, string>();
  const importedCourseIds = [...courseIds.values()];
  const existingShifts = await prisma.shift.findMany({
    where: {
      courseId: { in: importedCourseIds },
      parentShiftId: null,
    },
  });
  const existingShiftByKey = new Map(
    existingShifts.map((shift) => [
      shift.courseId + '\u0000' + shift.name,
      shift,
    ]),
  );
  const shiftsToCreate = [];

  for (const shift of shiftEntries) {
    const courseId = courseIds.get(shift.courseName)!;
    const key = shift.courseName + '\u0000' + shift.name;
    const existing = existingShiftByKey.get(courseId + '\u0000' + shift.name);
    const id = existing?.id ?? randomUUID();
    shiftIds.set(key, id);

    const data = {
      id,
      name: shift.name,
      type: shift.type,
      className: shift.className,
      enrolledStudents: shift.enrolledStudents,
      roomTypeReq: null,
      courseId,
    };

    if (!existing) {
      shiftsToCreate.push(data);
    } else if (
      existing.type !== shift.type ||
      existing.className !== shift.className ||
      existing.enrolledStudents !== shift.enrolledStudents
    ) {
      await prisma.shift.update({ where: { id: existing.id }, data });
    }
  }

  if (shiftsToCreate.length > 0) {
    await prisma.shift.createMany({ data: shiftsToCreate });
  }

  // Preserve all source rooms as strings. Some identifiers resemble scientific
  // notation, e.g. "1,00E+02", and must not be interpreted as numbers.
  const importedRoomMap = new Map<string, {
    name: string;
    building: string | null;
    capacity: number;
    examCapacity: number | null;
    type: string;
    features: string[];
  }>();

  for (const row of roomRows) {
    const name = row['Nome sala'].trim();
    if (!name) continue;

    const features = roomFeaturesFromRow(row, roomFeatureColumns);
    importedRoomMap.set(name, {
      name,
      building: row['Edifício'].trim() || null,
      capacity: parseInteger(row['Capacidade Normal'], 'Capacidade Normal', 0),
      examCapacity: row['Capacidade Exame'].trim()
        ? parseInteger(row['Capacidade Exame'], 'Capacidade Exame', 0)
        : null,
      type: roomTypeFromFeatures(features),
      features,
    });
  }

  const knownRoomNames = new Set(importedRoomMap.keys());
  const placeholderRooms = new Map<string, {
    name: string;
    building: string | null;
    capacity: number;
    examCapacity: number | null;
    type: string;
    features: string[];
  }>();

  for (let index = 0; index < sourceRows.length; index += 1) {
    const row = sourceRows[index];
    const roomName = row['Sala da aula'].trim();
    if (!roomName || knownRoomNames.has(roomName) || placeholderRooms.has(roomName)) continue;

    const featureValues = row['Características reais da sala']
      .split(',')
      .map((feature) => feature.trim())
      .filter((feature) => feature && !ROOM_FEATURE_METADATA.has(feature));
    const knownActualFeatures = featureValues.filter((feature) => roomFeatureSet.has(feature));
    placeholderRooms.set(roomName, {
      name: roomName,
      building: 'Não consta no catálogo de salas',
      capacity: row['Lotação'].trim()
        ? parseInteger(row['Lotação'], 'Lotação', index + 2)
        : 0,
      examCapacity: null,
      type: roomTypeFromFeatures(knownActualFeatures),
      features: knownActualFeatures,
    });
  }

  for (const [name, room] of placeholderRooms) importedRoomMap.set(name, room);

  await ensureRules();
  await deletePreviousImport();

  // Existing rooms are updated by exact name; unrelated rooms are never deleted.
  const featureIds = new Map<string, string>();
  for (const featureName of roomFeatureColumns) {
    const feature = await prisma.roomFeature.upsert({
      where: { name: featureName },
      update: {},
      create: { name: featureName },
      select: { id: true, name: true },
    });
    featureIds.set(feature.name, feature.id);
  }

  for (const room of importedRoomMap.values()) {
    const featureConnections = room.features
      .map((featureName) => featureIds.get(featureName))
      .filter((id): id is string => Boolean(id))
      .map((id) => ({ id }));

    const existing = await prisma.room.findUnique({
      where: { name: room.name },
      select: { id: true },
    });

    const scalarData = {
      building: room.building,
      capacity: room.capacity,
      examCapacity: room.examCapacity,
      type: room.type,
    };

    if (existing) {
      await prisma.room.update({
        where: { id: existing.id },
        data: {
          ...scalarData,
          features: { set: featureConnections },
        },
      });
    } else {
      await prisma.room.create({
        data: {
          name: room.name,
          ...scalarData,
          features: { connect: featureConnections },
        },
      });
    }
  }

  const roomIds = new Map<string, string>();
  const roomRecords = await prisma.room.findMany({
    where: { name: { in: [...importedRoomMap.keys()] } },
    select: { id: true, name: true },
  });
  for (const room of roomRecords) roomIds.set(room.name, room.id);

  // The source timetable has no professor column. Do not invent professor
  // assignments; professorId is intentionally left null for all imported rows.
  const schedule = await prisma.$transaction(async (transaction) => {
    await transaction.schedule.updateMany({
      where: { isMain: true },
      data: { isMain: false },
    });

    const createdSchedule = await transaction.schedule.create({
      data: {
        name: SCHEDULE_NAME,
        scenarioType: 'BASE',
        description:
          'Dados importados dos CSVs de exemplo do projeto (2022). ' +
          'O ficheiro de origem não disponibiliza a associação entre aulas e docentes; ' +
          'por isso os docentes ficam por atribuir. ' +
          skippedMissingDate + ' linhas sem data foram ignoradas.',
        isMain: true,
      },
    });

    const lessonData = validRows.map((lesson) => ({
      id: lesson.id,
      date: lesson.date,
      startTime: lesson.startTime,
      endTime: lesson.endTime,
      roomRequest: lesson.roomRequest || null,
      requiredRoomTypes: JSON.stringify(lesson.requirement.roomTypes),
      requiredFeatures: JSON.stringify(lesson.requirement.features),
      requiresRoom: lesson.requirement.requiresRoom,
      scheduleId: createdSchedule.id,
      shiftId: shiftIds.get(lesson.courseName + '\u0000' + lesson.shiftName)!,
      roomId: lesson.roomName ? roomIds.get(lesson.roomName) ?? null : null,
      professorId: null,
    }));

    const batchSize = 500;
    for (let index = 0; index < lessonData.length; index += batchSize) {
      await transaction.lesson.createMany({
        data: lessonData.slice(index, index + batchSize),
      });
    }

    return createdSchedule;
  }, { maxWait: 10000, timeout: 120000 });

  const evaluation = await evaluateScheduleRules(schedule.id);

  const result = {
    schedule: schedule.name,
    scheduleId: schedule.id,
    timetableFile: basename(timetableFile),
    roomsFile: basename(roomsFile),
    sourceRows: sourceRows.length,
    importedLessons: validRows.length,
    skippedMissingDate,
    skippedInvalidTime,
    courses: courseData.length,
    shifts: shiftEntries.length,
    rooms: importedRoomMap.size,
    catalogueRooms: roomRows.length,
    placeholderRooms: placeholderRooms.size,
    roomRequiredButMissing,
    noRoomRequired,
    noRoomRequiredButAssigned,
    professorsAssigned: 0,
    unknownRoomRequests: [...unknownRoomRequests].sort(),
    validation: {
      totalViolations: evaluation.totalViolations,
      errors: evaluation.errorsCount,
      warnings: evaluation.warningsCount,
    },
  };

  process.stdout.write('\nImportação concluída:\n');
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

main()
  .catch((error: unknown) => {
    process.stderr.write(
      'Erro na importação: ' +
        (error instanceof Error ? error.stack ?? error.message : String(error)) +
        '\n',
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
