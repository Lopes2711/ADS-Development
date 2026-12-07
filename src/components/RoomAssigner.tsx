'use client';

import { useEffect, useState, useTransition } from 'react';
import { allocateRoomAction } from '@/app/actions/rooms';

interface CandidateRoom {
  id: string;
  name: string;
  capacity: number;
  type: string;
  isAvailable: boolean;
  isCapacitySufficient: boolean;
  isTypeMatch: boolean;
  hasRequiredFeatures: boolean;
  missingFeatures: string[];
  score: number;
}

interface RoomAssignerProps {
  lessonId: string;
  currentRoomId: string | null;
  candidateRooms: CandidateRoom[];
}

export function RoomAssigner({
  lessonId,
  currentRoomId,
  candidateRooms,
}: RoomAssignerProps) {
  const [selectedRoomId, setSelectedRoomId] = useState(currentRoomId ?? '');
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  useEffect(() => {
    setSelectedRoomId(currentRoomId ?? '');
  }, [currentRoomId]);

  const currentRoom = candidateRooms.find((room) => room.id === currentRoomId);
  const availableRooms = candidateRooms.filter((room) =>
    room.id !== currentRoomId &&
    room.isAvailable &&
    room.isCapacitySufficient &&
    room.hasRequiredFeatures,
  );
  const canSave = selectedRoomId !== (currentRoomId ?? '') &&
    (selectedRoomId === '' || availableRooms.some((room) => room.id === selectedRoomId));

  const handleSave = () => {
    if (!canSave) return;
    setFeedback(null);
    setIsError(false);

    startTransition(async () => {
      try {
        await allocateRoomAction(lessonId, selectedRoomId);
        setFeedback(selectedRoomId ? 'Sala atribuída.' : 'Sala retirada.');
      } catch (error) {
        setIsError(true);
        setFeedback(error instanceof Error ? error.message : 'Não foi possível atualizar a sala.');
      }
    });
  };

  return (
    <div className="space-y-2">
      <div className="text-xs text-slate-600">
        <span className="font-medium text-slate-800">Sala atual: </span>
        {currentRoom
          ? currentRoom.name + ' · ' + currentRoom.capacity + ' lugares'
          : currentRoomId
            ? 'Atribuída'
            : 'Por atribuir'}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="sr-only" htmlFor={'room-' + lessonId}>Escolher sala</label>
        <select
          id={'room-' + lessonId}
          value={selectedRoomId}
          onChange={(event) => setSelectedRoomId(event.target.value)}
          disabled={isPending || availableRooms.length === 0 && !currentRoomId}
          className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 disabled:bg-slate-50"
        >
          {!currentRoomId && <option value="">Escolher sala…</option>}
          {currentRoomId && <option value="">Retirar atribuição atual</option>}
          {currentRoom && (
            <option value={currentRoom.id}>
              {currentRoom.name} (atual)
            </option>
          )}
          {availableRooms.map((room) => (
            <option key={room.id} value={room.id}>
              {room.name} · {room.capacity} lugares · {room.type}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={handleSave}
          disabled={isPending || !canSave}
          className="rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isPending ? 'A guardar…' : selectedRoomId ? 'Atribuir sala' : 'Retirar sala'}
        </button>
      </div>

      {availableRooms.length === 0 && !currentRoomId && (
        <p className="text-xs text-amber-800">Não há salas disponíveis que cumpram os requisitos desta aula.</p>
      )}
      {feedback && (
        <p role="status" aria-live="polite" className={'text-xs ' + (isError ? 'text-rose-700' : 'text-emerald-700')}>
          {feedback}
        </p>
      )}
    </div>
  );
}
