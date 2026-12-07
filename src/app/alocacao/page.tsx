import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { RoomAssigner } from '@/components/RoomAssigner';
import { RoomOptimizationButton } from '@/components/RoomOptimizationButton';

// @next-codemod-ignore
export const instant = false;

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

export default async function AlocacaoPage() {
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

  const [lessons, rooms] = await Promise.all([
    prisma.lesson.findMany({
      where: { scheduleId: mainSchedule.id },
      include: {
        shift: {
          include: {
            course: true,
            requiredFeatures: true,
          },
        },
        room: true,
        professor: true,
      },
      orderBy: { startTime: 'asc' },
    }),
    prisma.room.findMany({
      include: { features: true },
      orderBy: { capacity: 'desc' },
    }),
  ]);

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

  const candidateRoomsForLesson = (lesson: (typeof lessons)[number]) => {
    const requiredTypes = getRequiredRoomTypes(lesson);
    const requiredFeatures = new Set(
      getRequiredFeatures(lesson).map((feature) => feature.trim().toLocaleLowerCase()),
    );

    return rooms.map((room) => {
      const isAvailable = !lessons.some((other) => {
        if (other.id === lesson.id || other.roomId !== room.id) return false;
        return (
          lesson.startTime.getTime() < other.endTime.getTime() &&
          other.startTime.getTime() < lesson.endTime.getTime()
        );
      });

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
    });
  };

  const allocatedCount = lessons.filter((lesson) => lesson.roomId).length;
  const pendingCount = lessons.filter(
    (lesson) => lesson.requiresRoom && !lesson.roomId,
  ).length;
  const noRoomRequiredCount = lessons.filter((lesson) => !lesson.requiresRoom).length;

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
          <div className="text-2xl font-bold text-slate-900 mt-1">{lessons.length.toLocaleString('pt-PT')}</div>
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
        <h2 className="text-lg font-semibold text-slate-900">
          Salas Cadastradas ({rooms.length})
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {rooms.map((room) => (
            <div key={room.id} className="bg-white border border-slate-200 rounded-lg p-3">
              <div className="font-semibold text-slate-900 text-sm">{room.name}</div>
              <div className="text-xs text-slate-500 mt-1">
                Lotação: <span className="font-medium text-slate-700">{room.capacity}</span> lugares
                {room.examCapacity !== null && room.examCapacity !== undefined &&
                  <span> · Exame: {room.examCapacity}</span>}
              </div>
              <div className="text-xs text-blue-600 mt-0.5">{room.type}</div>
              {room.features.length > 0 && (
                <div className="text-[11px] text-slate-500 mt-1">
                  {room.features.map((feature) => feature.name).join(' · ')}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900">
          Aulas e Sugestões de Alocação ({lessons.length.toLocaleString('pt-PT')})
        </h2>
        <p className="text-xs text-slate-500">
          As salas ocupadas no mesmo horário, com lotação insuficiente ou sem os equipamentos
          obrigatórios não podem ser selecionadas. O tipo de sala é uma preferência quando existe
          outra alternativa compatível.
        </p>
        <div className="space-y-4">
          {lessons.map((lesson) => {
            const candidates = lesson.requiresRoom ? candidateRoomsForLesson(lesson) : [];
            const isCapacityOk = lesson.room
              ? lesson.room.capacity >= lesson.shift.enrolledStudents
              : false;
            const requiredRoomTypes = getRequiredRoomTypes(lesson);
            const isTypeOk =
              requiredRoomTypes.length === 0 ||
              requiredRoomTypes.some(
                (type) => lesson.room?.type.trim().toLocaleLowerCase() ===
                  type.trim().toLocaleLowerCase(),
              );
            const requestedFeatures = getRequiredFeatures(lesson);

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
                    {requestedFeatures.length > 0 && (
                      <p className="text-xs text-slate-500 mt-1">
                        Características obrigatórias: {requestedFeatures.join(', ')}
                      </p>
                    )}
                    {requiredRoomTypes.length > 0 && (
                      <p className="text-xs text-slate-500 mt-1">
                        Tipo(s) aceite(s): {requiredRoomTypes.join(' ou ')}
                      </p>
                    )}
                  </div>
                  <div className="text-right text-xs">
                    {!lesson.requiresRoom ? (
                      <div className="font-semibold text-slate-700">
                        Não necessita de sala
                        {lesson.room && (
                          <div className="font-normal text-slate-500 mt-1">
                            Sala registada no ficheiro: {lesson.room.name}
                          </div>
                        )}
                      </div>
                    ) : lesson.room ? (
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
                  {!lesson.requiresRoom ? (
                    <p className="text-xs text-slate-500">
                      Esta aula não será incluída no número de aulas por alocar. A sala original,
                      quando existe, só será libertada pelo otimizador se criar um conflito com
                      uma aula que necessita de sala.
                    </p>
                  ) : (
                    <>
                      <p className="text-xs font-semibold text-slate-700 mb-2">Salas candidatas</p>
                      <RoomAssigner
                        lessonId={lesson.id}
                        currentRoomId={lesson.roomId}
                        candidateRooms={candidates}
                      />
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
