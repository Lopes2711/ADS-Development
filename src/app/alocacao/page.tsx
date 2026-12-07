import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { RoomAssigner } from '@/components/RoomAssigner';
import { RoomOptimizationButton } from '@/components/RoomOptimizationButton';

// @next-codemod-ignore
export const instant = false;

const PAGE_SIZE = 50;
const REPAIR_RULES = [
  'ROOM_CAPACITY',
  'ROOM_TYPE',
  'ROOM_FEATURE_MISSING',
  'ROOM_REQUIREMENT_UNMAPPED',
];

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

type AlocacaoPageProps = {
  searchParams: Promise<{ page?: string }>;
};

export default async function AlocacaoPage({ searchParams }: AlocacaoPageProps) {
  const params = await searchParams;
  const requestedPage = Number.parseInt(params.page ?? '1', 10);
  const safeRequestedPage = Number.isFinite(requestedPage) && requestedPage > 0
    ? requestedPage
    : 1;

  const mainSchedule = await prisma.schedule.findFirst({
    where: { isMain: true },
    orderBy: { createdAt: 'asc' },
  });

  if (!mainSchedule) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-slate-900">Alocação de Salas</h1>
        <p className="text-sm text-slate-500">
          Ainda não existe um horário principal. Importa o CSV de horários ou carrega os dados de demonstração.
        </p>
        <Link href="/importar" className="text-sm text-blue-600 hover:underline">
          Ir para Transformação &amp; Estado da BD
        </Link>
      </div>
    );
  }

  const candidateWhere = {
    scheduleId: mainSchedule.id,
    requiresRoom: true,
    OR: [
      { roomId: null },
      { violations: { some: { ruleCode: { in: REPAIR_RULES } } } },
    ],
  };

  const [
    totalLessons,
    allocatedCount,
    pendingCount,
    noRoomRequiredCount,
    rooms,
    occupiedLessons,
    candidateTotal,
  ] = await Promise.all([
    prisma.lesson.count({ where: { scheduleId: mainSchedule.id } }),
    prisma.lesson.count({ where: { scheduleId: mainSchedule.id, roomId: { not: null } } }),
    prisma.lesson.count({ where: { scheduleId: mainSchedule.id, requiresRoom: true, roomId: null } }),
    prisma.lesson.count({ where: { scheduleId: mainSchedule.id, requiresRoom: false } }),
    prisma.room.findMany({
      include: { features: true },
      orderBy: { capacity: 'asc' },
    }),
    prisma.lesson.findMany({
      where: { scheduleId: mainSchedule.id, roomId: { not: null } },
      select: { id: true, roomId: true, startTime: true, endTime: true },
    }),
    prisma.lesson.count({ where: candidateWhere }),
  ]);

  const pageCount = Math.max(1, Math.ceil(candidateTotal / PAGE_SIZE));
  const page = Math.min(safeRequestedPage, pageCount);

  const lessons = await prisma.lesson.findMany({
    where: candidateWhere,
    include: {
      shift: { include: { course: true, requiredFeatures: true } },
      room: true,
    },
    orderBy: { startTime: 'asc' },
    take: PAGE_SIZE,
    skip: (page - 1) * PAGE_SIZE,
  });

  // Indexa as ocupações por sala uma única vez. As sugestões só precisam de
  // verificar os intervalos da sala candidata, não voltar a percorrer todas
  // as 26 mil aulas para cada combinação aula/sala.
  const occupiedByRoom = new Map<string, { id: string; start: number; end: number }[]>();
  for (const lesson of occupiedLessons) {
    if (!lesson.roomId) continue;
    const intervals = occupiedByRoom.get(lesson.roomId) ?? [];
    intervals.push({
      id: lesson.id,
      start: lesson.startTime.getTime(),
      end: lesson.endTime.getTime(),
    });
    occupiedByRoom.set(lesson.roomId, intervals);
  }

  for (const intervals of occupiedByRoom.values()) {
    intervals.sort((a, b) => a.start - b.start);
  }

  const getRequiredRoomTypes = (lesson: (typeof lessons)[number]) => {
    const configured = parseStringArray(lesson.requiredRoomTypes);
    if (configured.length > 0) return configured;
    return lesson.shift.roomTypeReq ? [lesson.shift.roomTypeReq] : [];
  };

  const getRequiredFeatures = (lesson: (typeof lessons)[number]) => {
    const configured = parseStringArray(lesson.requiredFeatures);
    if (configured.length > 0) return configured;
    return lesson.shift.requiredFeatures.map((feature) => feature.name);
  };

  const candidateRoomsForLesson = (
    lesson: (typeof lessons)[number],
    onlyCurrentRoom = false,
  ) => {
    const requiredTypes = getRequiredRoomTypes(lesson);
    const requiredFeatures = new Set(
      getRequiredFeatures(lesson).map((feature) => feature.trim().toLocaleLowerCase()),
    );

    const candidatePool = onlyCurrentRoom
      ? rooms.filter((room) => room.id === lesson.roomId)
      : rooms;

    return candidatePool.map((room) => {
      const roomIntervals = occupiedByRoom.get(room.id) ?? [];
      const start = lesson.startTime.getTime();
      const end = lesson.endTime.getTime();
      const isAvailable = !roomIntervals.some((other) =>
        other.id !== lesson.id && start < other.end && other.start < end,
      );

      const isCapacitySufficient = room.capacity >= lesson.shift.enrolledStudents;
      const isTypeMatch =
        requiredTypes.length === 0 ||
        requiredTypes.some(
          (type) => room.type.trim().toLocaleLowerCase() ===
            type.trim().toLocaleLowerCase(),
        );

      const roomFeatureNames = new Set(
        room.features.map((feature) => feature.name.trim().toLocaleLowerCase()),
      );
      const missingFeatures = [...requiredFeatures]
        .filter((feature) => !roomFeatureNames.has(feature));
      const hasRequiredFeatures = missingFeatures.length === 0;

      const score =
        isAvailable && isCapacitySufficient && hasRequiredFeatures
          ? (isTypeMatch ? 3 : 2)
          : 1;

      return {
        id: room.id,
        name: room.name,
        capacity: room.capacity,
        type: room.type,
        isAvailable,
        isCapacitySufficient,
        isTypeMatch,
        hasRequiredFeatures,
        missingFeatures,
        score,
      };
    }).sort((a, b) => {
      if (a.id === lesson.roomId) return -1;
      if (b.id === lesson.roomId) return 1;
      return b.score - a.score || a.capacity - b.capacity;
    }).slice(0, 8);
  };

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Alocação de Salas</h1>
          <p className="text-slate-500 text-sm mt-1">
            Requisito 4 — Sugestões com base na disponibilidade, lotação, tipo e equipamento
          </p>
          <p className="text-xs text-slate-400 mt-1">Horário avaliado: {mainSchedule.name}</p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <RoomOptimizationButton />
          <Link href="/" className="text-sm text-blue-600 hover:underline">&larr; Voltar ao Início</Link>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs uppercase font-medium text-slate-500">Aulas</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{totalLessons.toLocaleString('pt-PT')}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs uppercase font-medium text-slate-500">Salas</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{rooms.length.toLocaleString('pt-PT')}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs uppercase font-medium text-slate-500">Com sala</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">{allocatedCount.toLocaleString('pt-PT')}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs uppercase font-medium text-slate-500">Por alocar</div>
          <div className="text-2xl font-bold text-amber-700 mt-1">{pendingCount.toLocaleString('pt-PT')}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs uppercase font-medium text-slate-500">Sem necessidade</div>
          <div className="text-2xl font-bold text-slate-700 mt-1">{noRoomRequiredCount.toLocaleString('pt-PT')}</div>
        </div>
      </div>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Aulas que precisam de atenção ({candidateTotal.toLocaleString('pt-PT')})
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Mostram-se as aulas sem sala ou com uma alocação incompatível. As atribuições atuais
              das restantes aulas continuam a ser consideradas pelo otimizador global.
            </p>
          </div>
          <p className="text-xs text-slate-500">
            Página {page} de {pageCount}
          </p>
        </div>

        {lessons.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-5 text-sm text-slate-500">
            Não existem aulas por alocar nem alocações incompatíveis com os requisitos definidos.
          </div>
        ) : (
          <div className="space-y-4">
            {lessons.map((lesson) => {
              const requiredRoomTypes = getRequiredRoomTypes(lesson);
              const requiredFeatures = getRequiredFeatures(lesson);
              const hasUnmappedRoomRequirement = Boolean(
                lesson.requiresRoom &&
                lesson.roomRequest?.trim() &&
                requiredRoomTypes.length === 0 &&
                requiredFeatures.length === 0
              );
              const candidates = candidateRoomsForLesson(
                lesson,
                hasUnmappedRoomRequirement,
              );
              const isCapacityOk = lesson.room
                ? lesson.room.capacity >= lesson.shift.enrolledStudents
                : false;
              const isTypeOk =
                requiredRoomTypes.length === 0 ||
                requiredRoomTypes.some(
                  (type) => lesson.room?.type.trim().toLocaleLowerCase() ===
                    type.trim().toLocaleLowerCase(),
                );

              return (
                <article
                  key={lesson.id}
                  className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold text-slate-900">
                        {lesson.shift.course.acronym} — {lesson.shift.name}
                      </h3>
                      <p className="text-xs text-slate-500 mt-1">
                        {lesson.shift.enrolledStudents} alunos
                        {' · '}
                        {lesson.startTime.toLocaleDateString('pt-PT', { timeZone: 'UTC' })}
                        {' · '}
                        {lesson.startTime.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })}
                        {'–'}
                        {lesson.endTime.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })}
                      </p>
                      {lesson.roomRequest && (
                        <p className="text-xs text-slate-600 mt-1">
                          Requisito original: {lesson.roomRequest}
                        </p>
                      )}
                      {hasUnmappedRoomRequirement && (
                        <p className="mt-2 max-w-xl rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
                          O pedido de sala ainda não foi mapeado. O sistema não sugere uma sala
                          diferente até o requisito ser revisto; a sala atualmente registada é preservada.
                        </p>
                      )}
                      {requiredFeatures.length > 0 && (
                        <p className="text-xs text-slate-500 mt-1">
                          Características obrigatórias: {requiredFeatures.join(', ')}
                        </p>
                      )}
                      {requiredRoomTypes.length > 0 && (
                        <p className="text-xs text-slate-500 mt-1">
                          Tipo(s) aceite(s): {requiredRoomTypes.join(' ou ')}
                        </p>
                      )}
                    </div>
                    <div className="text-right text-xs">
                      {lesson.room ? (
                        <div className="font-semibold text-slate-800">
                          Sala atual: {lesson.room.name}
                          <div className="font-normal text-slate-500 mt-1">
                            {isCapacityOk ? 'Lotação suficiente' : 'Lotação insuficiente'}
                            {' · '}
                            {isTypeOk ? 'Tipo adequado' : 'Tipo diferente'}
                          </div>
                        </div>
                      ) : (
                        <span className="font-semibold text-amber-700">Sem sala atribuída</span>
                      )}
                    </div>
                  </div>
                  <div className="border-t border-slate-100 pt-3">
                    <p className="text-xs font-semibold text-slate-700 mb-2">
                      {hasUnmappedRoomRequirement ? 'Sala atualmente registada' : 'Melhores salas candidatas'}
                    </p>
                    <RoomAssigner
                      lessonId={lesson.id}
                      currentRoomId={lesson.roomId}
                      candidateRooms={candidates}
                    />
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {pageCount > 1 && (
          <nav aria-label="Paginação das aulas" className="flex items-center justify-between pt-2">
            {page > 1 ? (
              <Link
                href={'/alocacao?page=' + (page - 1)}
                className="text-sm text-blue-600 hover:underline"
              >
                &larr; Anterior
              </Link>
            ) : <span />}
            <span className="text-xs text-slate-500">
              {((page - 1) * PAGE_SIZE + 1).toLocaleString('pt-PT')}–{Math.min(page * PAGE_SIZE, candidateTotal).toLocaleString('pt-PT')}
              {' de '}
              {candidateTotal.toLocaleString('pt-PT')}
            </span>
            {page < pageCount ? (
              <Link
                href={'/alocacao?page=' + (page + 1)}
                className="text-sm text-blue-600 hover:underline"
              >
                Seguinte &rarr;
              </Link>
            ) : <span />}
          </nav>
        )}
      </section>
    </div>
  );
}
