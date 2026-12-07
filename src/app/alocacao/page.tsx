import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { RoomAssigner } from '@/components/RoomAssigner';
import { RoomOptimizationButton } from '@/components/RoomOptimizationButton';
import { PageHeader } from '@/components/PageHeader';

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
      <div>
        <PageHeader title="Salas" description="Atribui salas às aulas que ainda não têm uma atribuição compatível." />
        <p className="text-sm text-slate-600">
          Ainda não existe um horário oficial. <Link href="/importar" className="font-medium text-blue-700 hover:text-blue-900">Importa os dados</Link> para começar.
        </p>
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
    pendingCount,
    noRoomRequiredCount,
    rooms,
    occupiedLessons,
    candidateTotal,
  ] = await Promise.all([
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
    }).slice(0, 5);
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Salas"
        description="Atribui salas às aulas que ainda não têm uma atribuição compatível."
        action={<RoomOptimizationButton />}
      />

      <div className="mb-5 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <p><span className="font-semibold tabular-nums text-slate-950">{candidateTotal.toLocaleString('pt-PT')}</span> <span className="text-slate-500">aulas a rever</span></p>
        <p><span className="font-semibold tabular-nums text-slate-950">{rooms.length.toLocaleString('pt-PT')}</span> <span className="text-slate-500">salas disponíveis no catálogo</span></p>
        <p><span className="font-semibold tabular-nums text-slate-950">{noRoomRequiredCount.toLocaleString('pt-PT')}</span> <span className="text-slate-500">aulas sem necessidade de sala</span></p>
      </div>

      <section className="space-y-3">
        <div className="mb-3 flex items-end justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-950">Aulas a rever</h2>
          <p className="text-xs text-slate-500">Página {page} de {pageCount}</p>
        </div>

        {lessons.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-5 text-sm text-slate-500">
            Não existem aulas por alocar nem alocações incompatíveis com os requisitos definidos.
          </div>
        ) : (
          <div className="space-y-2">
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
                  className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 md:grid-cols-[minmax(0,1fr)_minmax(280px,360px)] md:items-center"
                >
                  <div className="min-w-0">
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
                        <p className="mt-1 text-xs text-slate-500">Pedido: {lesson.roomRequest}</p>
                      )}
                      {hasUnmappedRoomRequirement && (
                        <p className="mt-2 max-w-xl rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
                          O pedido de sala ainda não foi mapeado. O sistema não sugere uma sala
                          diferente até o requisito ser revisto; a sala atualmente registada é preservada.
                        </p>
                      )}
                      {(requiredFeatures.length > 0 || requiredRoomTypes.length > 0) && (
                        <details className="mt-2 text-xs text-slate-500">
                          <summary className="cursor-pointer font-medium hover:text-slate-800">Ver requisitos da sala</summary>
                          <div className="mt-1 space-y-1">
                            {requiredRoomTypes.length > 0 && <p>Tipo: {requiredRoomTypes.join(' ou ')}</p>}
                            {requiredFeatures.length > 0 && <p>Características: {requiredFeatures.join(', ')}</p>}
                          </div>
                        </details>
                      )}
                    </div>
                  <div className="border-t border-slate-100 pt-3 md:border-l md:border-t-0 md:pl-4 md:pt-0">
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
