import { prisma } from './prisma';
import { evaluateScheduleRules } from './ruleEngine';

export async function seedDatabase() {
  // Limpar tabelas por ordem para evitar conflitos de FK
  await prisma.violation.deleteMany({});
  await prisma.lesson.deleteMany({});
  await prisma.schedule.deleteMany({});
  await prisma.shift.deleteMany({});
  await prisma.course.deleteMany({});
  await prisma.professor.deleteMany({});
  await prisma.room.deleteMany({});
  await prisma.rule.deleteMany({});

  // Regras de negócio (Requisito 2)
  await prisma.rule.createMany({
    data: [
      {
        code: 'MAX_3H_CONSECUTIVAS',
        name: 'Duração Máxima de 3 Horas Consecutivas',
        description: 'Não devem existir blocos de aulas consecutivas do mesmo turno/UC com duração superior a 3 horas no mesmo dia.',
        isActive: true,
        severity: 'ERRO',
        parameters: JSON.stringify({ maxDurationMinutes: 180 }),
      },
      {
        code: 'PROFESSOR_OVERLAP',
        name: 'Sem Sobreposição de Docentes',
        description: 'Um professor não pode lecionar duas aulas no mesmo intervalo de tempo.',
        isActive: true,
        severity: 'ERRO',
      },
      {
        code: 'SHIFT_OVERLAP',
        name: 'Sem Sobreposição de Turnos',
        description: 'Uma turma/turno não pode ter aulas coincidentes no mesmo horário.',
        isActive: true,
        severity: 'ERRO',
      },
      {
        code: 'CLASS_OVERLAP',
        name: 'Sem Sobreposição da Turma',
        description: 'Uma turma/coorte de estudantes não pode ter aulas coincidentes no mesmo horário.',
        isActive: true,
        severity: 'ERRO',
      },
      {
        code: 'ROOM_OVERLAP',
        name: 'Sem Sobreposição de Salas',
        description: 'Uma sala não pode estar atribuída a duas aulas no mesmo intervalo de tempo.',
        isActive: true,
        severity: 'ERRO',
      },
      {
        code: 'ROOM_CAPACITY',
        name: 'Lotação Suficiente da Sala',
        description: 'A lotação da sala alocada deve ser igual ou superior ao número de alunos inscritos no turno.',
        isActive: true,
        severity: 'ERRO',
      },
      {
        code: 'ROOM_TYPE',
        name: 'Conformidade do Tipo de Sala',
        description: 'O tipo de sala deve coincidir com os requisitos pedagógicos da aula.',
        isActive: true,
        severity: 'AVISO',
      },
      {
        code: 'ROOM_FEATURE_MISSING',
        name: 'Características Obrigatórias da Sala',
        description: 'A sala deve possuir todas as características e equipamentos obrigatórios para a aula.',
        isActive: true,
        severity: 'ERRO',
      },
      {
        code: 'ROOM_REQUIREMENT_UNMAPPED',
        name: 'Pedido de Sala por Rever',
        description: 'O pedido original de sala não foi mapeado para um tipo ou característica reconhecida.',
        isActive: true,
        severity: 'AVISO',
      },
      {
        code: 'MISSING_ROOM',
        name: 'Sala Não Atribuída',
        description: 'Aula sem sala atribuída — necessita de atribuição.',
        isActive: true,
        severity: 'AVISO',
      },
    ],
  });

  // Horário principal (Schedule)
  const schedule = await prisma.schedule.create({
    data: { name: 'Horário 2026/27 S1', isMain: true },
  });

  // Salas
  const roomLab1 = await prisma.room.create({
    data: { name: 'Lab 1.10 (Informática)', capacity: 36, type: 'Laboratório' },
  });
  await prisma.room.create({
    data: { name: 'Lab 2.05 (Multimédia)', capacity: 40, type: 'Laboratório' },
  });
  const roomNormal1 = await prisma.room.create({
    data: { name: 'Sala D1.01', capacity: 45, type: 'Normal' },
  });
  const roomNormal2 = await prisma.room.create({
    data: { name: 'Sala C2.04', capacity: 25, type: 'Normal' },
  });
  const roomAuditorium1 = await prisma.room.create({
    data: { name: 'Grande Auditório ISCTE', capacity: 130, type: 'Anfiteatro' },
  });
  const roomAuditorium2 = await prisma.room.create({
    data: { name: 'Auditório Afonso de Barros', capacity: 80, type: 'Anfiteatro' },
  });

  // Docentes
  const profCarlos = await prisma.professor.create({
    data: { name: 'Prof. Doutor Carlos Silva', email: 'carlos.silva@iscte-iul.pt' },
  });
  const profMaria = await prisma.professor.create({
    data: { name: 'Prof.ª Doutora Maria Santos', email: 'maria.santos@iscte-iul.pt' },
  });
  const profPedro = await prisma.professor.create({
    data: { name: 'Prof. Doutor Pedro Ferreira', email: 'pedro.ferreira@iscte-iul.pt' },
  });
  const profAna = await prisma.professor.create({
    data: { name: 'Prof.ª Doutora Ana Ribeiro', email: 'ana.ribeiro@iscte-iul.pt' },
  });

  // Unidades Curriculares
  const courseADS = await prisma.course.create({
    data: { name: 'Arquitetura e Desenho de Software', acronym: 'ADS' },
  });
  const courseSD = await prisma.course.create({
    data: { name: 'Sistemas Distribuídos', acronym: 'SD' },
  });
  const courseBD = await prisma.course.create({
    data: { name: 'Bases de Dados Avançadas', acronym: 'BDA' },
  });
  const courseER = await prisma.course.create({
    data: { name: 'Engenharia de Requisitos', acronym: 'ER' },
  });

  // Turnos / Turmas
  const shiftADSTeorica = await prisma.shift.create({
    data: {
      name: 'ADS-T1',
      type: 'T',
      enrolledStudents: 95,
      roomTypeReq: 'Anfiteatro',
      courseId: courseADS.id,
    },
  });
  const shiftADSPL1 = await prisma.shift.create({
    data: {
      name: 'ADS-PL1',
      type: 'PL',
      enrolledStudents: 32,
      roomTypeReq: 'Laboratório',
      courseId: courseADS.id,
    },
  });
  const shiftADSPL2 = await prisma.shift.create({
    data: {
      name: 'ADS-PL2',
      type: 'PL',
      enrolledStudents: 68,
      roomTypeReq: 'Laboratório',
      courseId: courseADS.id,
    },
  });

  const shiftSDTeorica = await prisma.shift.create({
    data: {
      name: 'SD-T1',
      type: 'T',
      enrolledStudents: 75,
      roomTypeReq: 'Anfiteatro',
      courseId: courseSD.id,
    },
  });
  const shiftSDPL1 = await prisma.shift.create({
    data: {
      name: 'SD-PL1',
      type: 'PL',
      enrolledStudents: 35,
      roomTypeReq: 'Laboratório',
      courseId: courseSD.id,
    },
  });

  const shiftBDATeorica = await prisma.shift.create({
    data: {
      name: 'BDA-T1',
      type: 'T',
      enrolledStudents: 80,
      roomTypeReq: 'Anfiteatro',
      courseId: courseBD.id,
    },
  });
  const shiftBDAPL1 = await prisma.shift.create({
    data: {
      name: 'BDA-PL1',
      type: 'PL',
      enrolledStudents: 34,
      roomTypeReq: 'Laboratório',
      courseId: courseBD.id,
    },
  });

  const shiftERTP1 = await prisma.shift.create({
    data: {
      name: 'ER-TP1',
      type: 'TP',
      enrolledStudents: 42,
      roomTypeReq: 'Normal',
      courseId: courseER.id,
    },
  });

  // Aulas de demonstração
  const baseDate = new Date();
  baseDate.setHours(0, 0, 0, 0);
  const dSegunda = new Date(baseDate);
  dSegunda.setDate(baseDate.getDate() + (1 - baseDate.getDay() + 7) % 7);

  await prisma.lesson.create({
    data: {
      date: dSegunda,
      startTime: new Date(new Date(dSegunda).setHours(9, 0, 0, 0)),
      endTime: new Date(new Date(dSegunda).setHours(11, 0, 0, 0)),
      scheduleId: schedule.id,
      shiftId: shiftADSTeorica.id,
      roomId: roomAuditorium1.id,
      professorId: profCarlos.id,
    },
  });

  await prisma.lesson.create({
    data: {
      date: dSegunda,
      startTime: new Date(new Date(dSegunda).setHours(11, 30, 0, 0)),
      endTime: new Date(new Date(dSegunda).setHours(13, 30, 0, 0)),
      scheduleId: schedule.id,
      shiftId: shiftADSPL1.id,
      roomId: roomLab1.id,
      professorId: profCarlos.id,
    },
  });

  await prisma.lesson.create({
    data: {
      date: dSegunda,
      startTime: new Date(new Date(dSegunda).setHours(14, 0, 0, 0)),
      endTime: new Date(new Date(dSegunda).setHours(18, 0, 0, 0)),
      scheduleId: schedule.id,
      shiftId: shiftADSPL2.id,
      roomId: null,
      professorId: profPedro.id,
    },
  });

  const dTerca = new Date(dSegunda);
  dTerca.setDate(dSegunda.getDate() + 1);
  await prisma.lesson.create({
    data: {
      date: dTerca,
      startTime: new Date(new Date(dTerca).setHours(10, 0, 0, 0)),
      endTime: new Date(new Date(dTerca).setHours(12, 0, 0, 0)),
      scheduleId: schedule.id,
      shiftId: shiftSDTeorica.id,
      roomId: roomAuditorium2.id,
      professorId: profMaria.id,
    },
  });

  await prisma.lesson.create({
    data: {
      date: dTerca,
      startTime: new Date(new Date(dTerca).setHours(14, 0, 0, 0)),
      endTime: new Date(new Date(dTerca).setHours(16, 30, 0, 0)),
      scheduleId: schedule.id,
      shiftId: shiftSDPL1.id,
      roomId: roomNormal1.id,
      professorId: profMaria.id,
    },
  });

  const dQuarta = new Date(dSegunda);
  dQuarta.setDate(dSegunda.getDate() + 2);
  await prisma.lesson.create({
    data: {
      date: dQuarta,
      startTime: new Date(new Date(dQuarta).setHours(9, 30, 0, 0)),
      endTime: new Date(new Date(dQuarta).setHours(11, 30, 0, 0)),
      scheduleId: schedule.id,
      shiftId: shiftERTP1.id,
      roomId: roomNormal2.id,
      professorId: profAna.id,
    },
  });

  await prisma.lesson.create({
    data: {
      date: dQuarta,
      startTime: new Date(new Date(dQuarta).setHours(11, 30, 0, 0)),
      endTime: new Date(new Date(dQuarta).setHours(13, 30, 0, 0)),
      scheduleId: schedule.id,
      shiftId: shiftBDATeorica.id,
      roomId: roomAuditorium1.id,
      professorId: profPedro.id,
    },
  });

  const dQuinta = new Date(dSegunda);
  dQuinta.setDate(dSegunda.getDate() + 3);
  await prisma.lesson.create({
    data: {
      date: dQuinta,
      startTime: new Date(new Date(dQuinta).setHours(14, 0, 0, 0)),
      endTime: new Date(new Date(dQuinta).setHours(16, 0, 0, 0)),
      scheduleId: schedule.id,
      shiftId: shiftBDAPL1.id,
      roomId: null,
      professorId: profPedro.id,
    },
  });

  await evaluateScheduleRules(schedule.id);
  return { success: true };
}
