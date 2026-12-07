import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { RoomAssigner } from '@/components/RoomAssigner';
import { RoomOptimizationButton } from '@/components/RoomOptimizationButton';

// @next-codemod-ignore
export const instant = false;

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
          Ainda não existe um horário principal. Carrega primeiro os dados de demonstração.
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

  const candidateRoomsForLesson = (lesson: (typeof lessons)[number]) =>
    rooms.map((room) => {
      const isAvailable = !lessons.some((other) => {
        if (other.id === lesson.id || other.roomId !== room.id) return false;
        return (
          lesson.startTime.getTime() < other.endTime.getTime() &&
          other.startTime.getTime() < lesson.endTime.getTime()
        );
      });

      const isCapacitySufficient = room.capacity >= lesson.shift.enrolledStudents;
      const isTypeMatch =
        !lesson.shift.roomTypeReq ||
        room.type.trim().toLocaleLowerCase() ===
          lesson.shift.roomTypeReq.trim().toLocaleLowerCase();

      const roomFeatureNames = new Set(
        room.features.map((feature) => feature.name.trim().toLocaleLowerCase()),
      );
      const missingFeatures = lesson.shift.requiredFeatures
        .filter((feature) => !roomFeatureNames.has(feature.name.trim().toLocaleLowerCase()))
        .map((feature) => feature.name);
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

  const allocatedCount = lessons.filter((lesson) => lesson.roomId).length;
  const pendingCount = lessons.length - allocatedCount;

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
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

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs uppercase font-medium text-slate-500">Aulas</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{lessons.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs uppercase font-medium text-slate-500">Salas</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{rooms.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs uppercase font-medium text-slate-500">Alocadas</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">{allocatedCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs uppercase font-medium text-slate-500">Por alocar</div>
          <div className="text-2xl font-bold text-amber-700 mt-1">{pendingCount}</div>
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
          Aulas e Sugestões de Alocação ({lessons.length})
        </h2>
        <p className="text-xs text-slate-500">
          As salas ocupadas no mesmo horário, com lotação insuficiente ou sem os equipamentos
          obrigatórios não podem ser selecionadas. Uma sala de tipo diferente pode ser escolhida,
          mas será assinalada como não ideal.
        </p>
        <div className="space-y-4">
          {lessons.map((lesson) => {
            const candidates = candidateRoomsForLesson(lesson);
            const isCapacityOk = lesson.room
              ? lesson.room.capacity >= lesson.shift.enrolledStudents
              : false;
            const isTypeOk =
              !lesson.shift.roomTypeReq ||
              (lesson.room?.type.trim().toLocaleLowerCase() ===
                lesson.shift.roomTypeReq.trim().toLocaleLowerCase());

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
                      {lesson.shift.enrolledStudents} alunos · {lesson.shift.roomTypeReq ?? 'Qualquer tipo'}
                      {' · '}
                      {lesson.startTime.toLocaleDateString('pt-PT')}
                      {' · '}
                      {lesson.startTime.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}
                      {'–'}
                      {lesson.endTime.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}
                    </p>
                    {lesson.shift.requiredFeatures.length > 0 && (
                      <p className="text-xs text-slate-500 mt-1">
                        Equipamento necessário: {lesson.shift.requiredFeatures.map((feature) => feature.name).join(', ')}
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
                  <p className="text-xs font-semibold text-slate-700 mb-2">Salas candidatas</p>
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
      </section>
    </div>
  );
}
