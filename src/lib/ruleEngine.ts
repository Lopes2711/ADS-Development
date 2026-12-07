import { prisma } from './prisma';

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

type Severity = 'ERRO' | 'AVISO';

interface ViolationDraft {
  lessonId: string;
  relatedLessonId?: string;
  ruleCode: string;
  description: string;
  severity: Severity;
  courseAcronym: string;
  shiftName: string;
}

interface EvaluationSummary {
  totalLessons: number;
  totalViolations: number;
  errorsCount: number;
  warningsCount: number;
}

/**
 * Avalia um horário de forma isolada.
 *
 * Quando scheduleId não é indicado, avalia todos os horários existentes.
 * As violações antigas são substituídas apenas para o horário avaliado.
 */
export async function evaluateScheduleRules(scheduleId?: string): Promise<EvaluationSummary> {
  const activeRules = await prisma.rule.findMany({
    where: { isActive: true },
  });
  const ruleMap = new Map(activeRules.map((rule) => [rule.code, rule]));

  const schedules = await prisma.schedule.findMany({
    where: scheduleId ? { id: scheduleId } : undefined,
    orderBy: { createdAt: 'asc' },
  });

  if (scheduleId && schedules.length === 0) {
    throw new Error('Horário não encontrado.');
  }

  const summary: EvaluationSummary = {
    totalLessons: 0,
    totalViolations: 0,
    errorsCount: 0,
    warningsCount: 0,
  };

  for (const schedule of schedules) {
    const lessons = await prisma.lesson.findMany({
      where: { scheduleId: schedule.id },
      include: {
        shift: { include: { course: true, requiredFeatures: true } },
        room: { include: { features: true } },
        professor: true,
      },
      orderBy: { startTime: 'asc' },
    });

    const drafts: ViolationDraft[] = [];

    const addViolation = (
      ruleCode: string,
      lesson: (typeof lessons)[number],
      description: string,
      fallbackSeverity: Severity,
      relatedLesson?: (typeof lessons)[number],
    ) => {
      const rule = ruleMap.get(ruleCode);
      if (!rule) return;

      const severity: Severity = rule.severity === 'ERRO' || rule.severity === 'AVISO'
        ? rule.severity
        : fallbackSeverity;
      drafts.push({
        lessonId: lesson.id,
        relatedLessonId: relatedLesson?.id,
        ruleCode,
        description,
        severity,
        courseAcronym: lesson.shift.course.acronym,
        shiftName: lesson.shift.name,
      });
    };

    // Regras relativas a cada aula e à respetiva sala.
    for (const lesson of lessons) {
      // A fonte pode conter uma sala informativa mesmo quando a aula
      // está explicitamente marcada como não necessitando de sala.
      // Nesse caso não se aplicam regras de capacidade/tipo/equipamento;
      // os conflitos de ocupação continuam a ser verificados abaixo.
      if (!lesson.requiresRoom) continue;

      const configuredRoomTypes = parseStringArray(lesson.requiredRoomTypes);
      const effectiveRoomTypes = configuredRoomTypes.length > 0
        ? configuredRoomTypes
        : lesson.shift.roomTypeReq ? [lesson.shift.roomTypeReq] : [];
      const configuredFeatures = parseStringArray(lesson.requiredFeatures);
      const effectiveRequiredFeatures = configuredFeatures.length > 0
        ? configuredFeatures
        : lesson.shift.requiredFeatures.map((feature) => feature.name);
      const hasUnmappedRoomRequirement = Boolean(
        lesson.requiresRoom &&
        lesson.roomRequest?.trim() &&
        effectiveRoomTypes.length === 0 &&
        effectiveRequiredFeatures.length === 0,
      );

      if (hasUnmappedRoomRequirement) {
        addViolation(
          'ROOM_REQUIREMENT_UNMAPPED',
          lesson,
          'O pedido de sala "' + lesson.roomRequest +
            '" ainda não está associado a um tipo de sala ou característica reconhecida. ' +
            'A atribuição automática fica limitada até o requisito ser revisto.',
          'AVISO',
        );
      }

      if (!lesson.room) {
        if (lesson.requiresRoom) {
          addViolation(
            'MISSING_ROOM',
            lesson,
            'A aula de ' + lesson.shift.course.acronym + ' (' + lesson.shift.name +
              ') necessita de sala, mas ainda não tem nenhuma atribuída (' +
              lesson.shift.enrolledStudents + ' alunos inscritos).',
            'AVISO',
          );
        }
        continue;
      }

      const assignedRoom = lesson.room;

      if (assignedRoom.capacity < lesson.shift.enrolledStudents) {
        addViolation(
          'ROOM_CAPACITY',
          lesson,
          'A sala ' + assignedRoom.name + ' tem ' + assignedRoom.capacity +
            ' lugares, mas o turno ' + lesson.shift.name + ' tem ' +
            lesson.shift.enrolledStudents + ' alunos inscritos.',
          'ERRO',
        );
      }

      if (
        effectiveRoomTypes.length > 0 &&
        !effectiveRoomTypes.some(
          (type) => type.trim().toLocaleLowerCase() ===
            assignedRoom.type.trim().toLocaleLowerCase(),
        )
      ) {
        addViolation(
          'ROOM_TYPE',
          lesson,
          'A aula requer um dos tipos de sala "' + effectiveRoomTypes.join('", "') +
            '", mas está alocada à sala ' + assignedRoom.name +
            ' do tipo "' + assignedRoom.type + '".',
          'AVISO',
        );
      }

      const availableFeatureNames = new Set(
        assignedRoom.features.map((feature) => feature.name.trim().toLocaleLowerCase()),
      );
      const missingFeatures = effectiveRequiredFeatures.filter(
        (feature) => !availableFeatureNames.has(feature.trim().toLocaleLowerCase()),
      );

      if (missingFeatures.length > 0) {
        addViolation(
          'ROOM_FEATURE_MISSING',
          lesson,
          'A sala ' + assignedRoom.name + ' não possui as características obrigatórias: ' +
            missingFeatures.join(', ') + '.',
          'ERRO',
        );
      }
    }

    // Regra das três horas: soma blocos consecutivos do mesmo turno/UC no mesmo dia.
    // Turnos diferentes da mesma UC não são agregados, pois podem corresponder a grupos
    // de estudantes distintos e até decorrer em paralelo.
    const lessonsByCourseCohortAndDay = new Map<string, typeof lessons>();
    for (const lesson of lessons) {
      const dayKey = lesson.date.toISOString().slice(0, 10);

      // Turnos diferentes da mesma UC e da mesma coorte contam para o mesmo
      // bloco consecutivo. Os grupos criados por desdobramento mantêm-se
      // separados através do respetivo identificador de turno filho.
      const cohortKey = lesson.shift.parentShiftId
        ? 'split:' + lesson.shiftId
        : lesson.shift.className
          ? 'class:' + lesson.shift.className
              .split(',')
              .map((name) => name.trim().toLocaleLowerCase())
              .filter(Boolean)
              .sort()
              .join(',')
          : 'shift:' + lesson.shiftId;

      const key = lesson.shift.courseId + '|' + cohortKey + '|' + dayKey;
      const group = lessonsByCourseCohortAndDay.get(key) ?? [];
      group.push(lesson);
      lessonsByCourseCohortAndDay.set(key, group);
    }

    const maxDurationRule = ruleMap.get('MAX_3H_CONSECUTIVAS');
    if (maxDurationRule) {
      let maxDurationMinutes = 180;
      if (maxDurationRule.parameters) {
        try {
          const parameters = JSON.parse(maxDurationRule.parameters) as {
            maxDurationMinutes?: number;
          };
          if (
            typeof parameters.maxDurationMinutes === 'number' &&
            Number.isFinite(parameters.maxDurationMinutes) &&
            parameters.maxDurationMinutes > 0
          ) {
            maxDurationMinutes = parameters.maxDurationMinutes;
          }
        } catch {
          // Mantém o limite predefinido quando os parâmetros não são JSON válido.
        }
      }

      for (const group of lessonsByCourseCohortAndDay.values()) {
        group.sort((a, b) => a.startTime.getTime() - b.startTime.getTime());

        let block: typeof lessons = [];
        let blockEnd = Number.NEGATIVE_INFINITY;

        const validateBlock = () => {
          if (block.length === 0) return;

          const firstLesson = block[0];
          const lastLesson = block.reduce((latest, lesson) =>
            lesson.endTime.getTime() > latest.endTime.getTime() ? lesson : latest,
          );
          const durationMinutes =
            (blockEnd - firstLesson.startTime.getTime()) / 60000;

          if (durationMinutes > maxDurationMinutes) {
            addViolation(
              'MAX_3H_CONSECUTIVAS',
              firstLesson,
              'O bloco consecutivo de ' + firstLesson.shift.course.acronym +
                ' (' + (firstLesson.shift.className ?? firstLesson.shift.name) + ') dura ' +
                (durationMinutes / 60).toLocaleString('pt-PT', { maximumFractionDigits: 2 }) +
                ' horas, ultrapassando o limite de ' + (maxDurationMinutes / 60) + ' horas.',
              'ERRO',
              lastLesson.id === firstLesson.id ? undefined : lastLesson,
            );
          }
        };

        for (const lesson of group) {
          const lessonStart = lesson.startTime.getTime();
          const isConsecutive = block.length > 0 && lessonStart <= blockEnd;

          if (block.length > 0 && !isConsecutive) {
            validateBlock();
            block = [];
            blockEnd = Number.NEGATIVE_INFINITY;
          }

          block.push(lesson);
          blockEnd = Math.max(blockEnd, lesson.endTime.getTime());
        }

        validateBlock();
      }
    }

    // Conflitos temporais: docente, turno e sala.
    // As aulas estão ordenadas por início. Quando a próxima aula começa
    // depois do fim da aula atual, podemos terminar a pesquisa desse bloco.
    // Isto evita comparar todas as 26 mil aulas entre si.
    for (let i = 0; i < lessons.length; i++) {
      const first = lessons[i];
      const firstEnd = first.endTime.getTime();

      for (let j = i + 1; j < lessons.length; j++) {
        const second = lessons[j];
        const secondStart = second.startTime.getTime();
        if (secondStart >= firstEnd) break;

        const overlaps =
          first.startTime.getTime() < second.endTime.getTime() &&
          secondStart < firstEnd;

        if (!overlaps) continue;

        if (
          first.professorId &&
          second.professorId &&
          first.professorId === second.professorId
        ) {
          addViolation(
            'PROFESSOR_OVERLAP',
            first,
            'O docente ' + (first.professor?.name ?? 'sem nome') +
              ' tem aulas simultâneas em ' + first.shift.course.acronym +
              ' (' + first.shift.name + ') e ' + second.shift.course.acronym +
              ' (' + second.shift.name + ').',
            'ERRO',
            second,
          );
        }

        if (first.shiftId === second.shiftId) {
          addViolation(
            'SHIFT_OVERLAP',
            first,
            'O turno ' + first.shift.name + ' tem duas aulas sobrepostas.',
            'ERRO',
            second,
          );
        }

        const firstClassNames = new Set(
          (first.shift.className ?? '')
            .split(',')
            .map((name) => name.trim().toLocaleLowerCase())
            .filter(Boolean),
        );
        const sharesStudentClass = (second.shift.className ?? '')
          .split(',')
          .map((name) => name.trim().toLocaleLowerCase())
          .filter(Boolean)
          .some((name) => firstClassNames.has(name));

        const siblingSplitGroups =
          first.shift.parentShiftId !== null &&
          first.shift.parentShiftId === second.shift.parentShiftId;

        if (
          sharesStudentClass &&
          !siblingSplitGroups &&
          first.shiftId !== second.shiftId
        ) {
          addViolation(
            'CLASS_OVERLAP',
            first,
            'A turma ' + first.shift.className +
              ' tem aulas simultâneas em ' + first.shift.course.acronym +
              ' (' + first.shift.name + ') e ' + second.shift.course.acronym +
              ' (' + second.shift.name + ').',
            'ERRO',
            second,
          );
        }

        if (
          first.roomId &&
          second.roomId &&
          first.roomId === second.roomId
        ) {
          addViolation(
            'ROOM_OVERLAP',
            first,
            'A sala ' + (first.room?.name ?? first.roomId) +
              ' está atribuída simultaneamente aos turnos ' +
              first.shift.name + ' e ' + second.shift.name + '.',
            'ERRO',
            second,
          );
        }
      }
    }

    // Substitui apenas as violações deste horário; outros cenários ficam intactos.
    await prisma.$transaction(async (transaction) => {
      await transaction.violation.deleteMany({
        where: { scheduleId: schedule.id },
      });

      if (drafts.length > 0) {
        const violationData = drafts.map((violation) => ({
          scheduleId: schedule.id,
          lessonId: violation.lessonId,
          relatedLessonId: violation.relatedLessonId ?? null,
          ruleCode: violation.ruleCode,
          description: violation.description,
          severity: violation.severity,
        }));

        const batchSize = 500;
        for (let index = 0; index < violationData.length; index += batchSize) {
          await transaction.violation.createMany({
            data: violationData.slice(index, index + batchSize),
          });
        }
      }
    }, { maxWait: 10000, timeout: 120000 });

    const errors = drafts.filter((violation) => violation.severity === 'ERRO').length;
    const warnings = drafts.filter((violation) => violation.severity === 'AVISO').length;

    summary.totalLessons += lessons.length;
    summary.totalViolations += drafts.length;
    summary.errorsCount += errors;
    summary.warningsCount += warnings;
  }

  return summary;
}
