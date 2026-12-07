from __future__ import annotations

from collections import defaultdict
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from ortools.sat.python import cp_model


class RoomInput(BaseModel):
    id: str
    name: str
    capacity: int = Field(ge=0)
    type: str
    features: list[str] = Field(default_factory=list)


class LessonInput(BaseModel):
    id: str
    start_time: int
    end_time: int
    enrolled_students: int = Field(ge=0)
    required_room_type: str | None = None
    required_features: list[str] = Field(default_factory=list)
    current_room_id: str | None = None

    @property
    def has_valid_interval(self) -> bool:
        return self.end_time > self.start_time


class RoomSolveRequest(BaseModel):
    lessons: list[LessonInput]
    rooms: list[RoomInput]
    max_time_seconds: int = Field(default=15, ge=1, le=120)
    num_search_workers: int = Field(default=8, ge=1, le=32)


class RoomAssignment(BaseModel):
    lesson_id: str
    room_id: str | None
    status: Literal["ASSIGNED", "UNASSIGNED"]
    reason: str | None = None


class RoomSolveResponse(BaseModel):
    status: str
    objective_value: int | None
    solver_time_seconds: float
    total_lessons: int
    assigned_count: int
    unassigned_count: int
    assignments: list[RoomAssignment]


def _normalise(value: str) -> str:
    return value.strip().casefold()


def solve_room_allocations(request: RoomSolveRequest) -> RoomSolveResponse:
    """Finds a global room assignment while avoiding room/time collisions."""
    lesson_ids = [lesson.id for lesson in request.lessons]
    room_ids = [room.id for room in request.rooms]

    if len(lesson_ids) != len(set(lesson_ids)):
        raise ValueError("Os identificadores das aulas têm de ser únicos.")
    if len(room_ids) != len(set(room_ids)):
        raise ValueError("Os identificadores das salas têm de ser únicos.")

    for lesson in request.lessons:
        if not lesson.has_valid_interval:
            raise ValueError(f"Intervalo temporal inválido na aula {lesson.id}.")

    rooms_by_id = {room.id: room for room in request.rooms}
    candidates: dict[str, list[RoomInput]] = {}
    for lesson in request.lessons:
        required_features = {_normalise(name) for name in lesson.required_features}
        lesson_candidates = [
            room
            for room in request.rooms
            if room.capacity >= lesson.enrolled_students
            and required_features.issubset({_normalise(name) for name in room.features})
        ]
        candidates[lesson.id] = lesson_candidates

    model = cp_model.CpModel()
    assign: dict[tuple[str, str], cp_model.IntVar] = {}
    unassigned: dict[str, cp_model.IntVar] = {}
    objective_terms = []

    # Every lesson gets one room or is explicitly left unassigned.
    for lesson in request.lessons:
        choices = []
        unassigned_var = model.new_bool_var(f"unassigned_{lesson.id}")
        unassigned[lesson.id] = unassigned_var
        choices.append(unassigned_var)
        objective_terms.append(100_000 * unassigned_var)

        for room in candidates[lesson.id]:
            variable = model.new_bool_var(f"lesson_{lesson.id}_room_{room.id}")
            assign[(lesson.id, room.id)] = variable
            choices.append(variable)

            # Prefer a matching room type, preserve an existing valid assignment,
            # then prefer a room with less unused capacity.
            room_cost = 0
            if (
                lesson.required_room_type
                and _normalise(room.type) != _normalise(lesson.required_room_type)
            ):
                room_cost += 1_000
            if lesson.current_room_id and lesson.current_room_id != room.id:
                room_cost += 100
            room_cost += min(room.capacity - lesson.enrolled_students, 500)
            objective_terms.append(room_cost * variable)

        if not candidates[lesson.id]:
            model.add(unassigned_var == 1)

        model.add_exactly_one(choices)

    # Sweep-line conflict detection: only compare lessons whose intervals overlap.
    # This avoids generating all possible lesson pairs for large timetables.
    sorted_lessons = sorted(request.lessons, key=lambda item: item.start_time)
    active: list[LessonInput] = []
    for lesson in sorted_lessons:
        active = [item for item in active if item.end_time > lesson.start_time]
        current_candidate_ids = {room.id for room in candidates[lesson.id]}

        for other in active:
            common_room_ids = current_candidate_ids.intersection(
                room.id for room in candidates[other.id]
            )
            for room_id in common_room_ids:
                model.add(
                    assign[(lesson.id, room_id)] + assign[(other.id, room_id)] <= 1
                )
        active.append(lesson)

    model.minimize(sum(objective_terms))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = request.max_time_seconds
    solver.parameters.num_search_workers = request.num_search_workers
    status = solver.solve(model)

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return RoomSolveResponse(
            status=solver.status_name(status),
            objective_value=None,
            solver_time_seconds=solver.wall_time,
            total_lessons=len(request.lessons),
            assigned_count=0,
            unassigned_count=len(request.lessons),
            assignments=[
                RoomAssignment(
                    lesson_id=lesson.id,
                    room_id=None,
                    status="UNASSIGNED",
                    reason="O solver não encontrou uma solução dentro do limite definido.",
                )
                for lesson in request.lessons
            ],
        )

    assignments: list[RoomAssignment] = []
    assigned_count = 0

    for lesson in request.lessons:
        selected_room_id = next(
            (
                room.id
                for room in candidates[lesson.id]
                if solver.boolean_value(assign[(lesson.id, room.id)])
            ),
            None,
        )

        if selected_room_id is not None:
            assigned_count += 1
            assignments.append(
                RoomAssignment(
                    lesson_id=lesson.id,
                    room_id=selected_room_id,
                    status="ASSIGNED",
                )
            )
        else:
            reason = (
                "Não existe sala com capacidade e características compatíveis."
                if not candidates[lesson.id]
                else "Não foi possível atribuir uma sala sem criar conflitos no mesmo horário."
            )
            assignments.append(
                RoomAssignment(
                    lesson_id=lesson.id,
                    room_id=None,
                    status="UNASSIGNED",
                    reason=reason,
                )
            )

    return RoomSolveResponse(
        status=solver.status_name(status),
        objective_value=int(solver.objective_value),
        solver_time_seconds=solver.wall_time,
        total_lessons=len(request.lessons),
        assigned_count=assigned_count,
        unassigned_count=len(request.lessons) - assigned_count,
        assignments=assignments,
    )


app = FastAPI(
    title="ISCTE Timetable Optimizer",
    version="0.1.0",
    description="Global room allocation with Google OR-Tools CP-SAT.",
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/solve/rooms", response_model=RoomSolveResponse)
def solve_rooms(request: RoomSolveRequest) -> RoomSolveResponse:
    try:
        return solve_room_allocations(request)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
