from __future__ import annotations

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
    required_room_types: list[str] = Field(default_factory=list)
    required_features: list[str] = Field(default_factory=list)
    requires_room: bool = True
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
    status: Literal["ASSIGNED", "UNASSIGNED", "NOT_REQUIRED"]
    reason: str | None = None


class RoomSolveResponse(BaseModel):
    status: str
    objective_value: int | None
    solver_time_seconds: float
    total_lessons: int
    assigned_count: int
    unassigned_count: int
    not_required_count: int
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

    # Identify only existing room allocations that already conflict with
    # another lesson. All other valid allocations are kept as fixed candidates,
    # reducing the CP-SAT model considerably for large timetables.
    conflicting_existing_room_lessons: set[str] = set()
    sorted_for_conflicts = sorted(request.lessons, key=lambda item: item.start_time)
    active_for_conflicts: list[LessonInput] = []

    for lesson in sorted_for_conflicts:
        active_for_conflicts = [
            other for other in active_for_conflicts
            if other.end_time > lesson.start_time
        ]
        if lesson.current_room_id:
            for other in active_for_conflicts:
                if other.current_room_id == lesson.current_room_id:
                    conflicting_existing_room_lessons.add(lesson.id)
                    conflicting_existing_room_lessons.add(other.id)
        active_for_conflicts.append(lesson)

    candidates: dict[str, list[RoomInput]] = {}

    for lesson in request.lessons:
        current_room = rooms_by_id.get(lesson.current_room_id or "")

        if not lesson.requires_room:
            # A lesson marked as not requiring a room keeps its current room
            # when it has one and remains capacity-compatible. If there is a
            # conflict, the solver may release that room instead.
            lesson_candidates = (
                [current_room]
                if current_room and current_room.capacity >= lesson.enrolled_students
                else []
            )
        else:
            required_features = {_normalise(name) for name in lesson.required_features}
            eligible_rooms = [
                room
                for room in request.rooms
                if room.capacity >= lesson.enrolled_students
                and required_features.issubset({_normalise(name) for name in room.features})
            ]

            current_room_matches_type = (
                not lesson.required_room_types
                or any(
                    _normalise(current_room.type) == _normalise(required_type)
                    for required_type in lesson.required_room_types
                )
                if current_room
                else False
            )

            if (
                current_room
                and current_room in eligible_rooms
                and current_room_matches_type
                and lesson.id not in conflicting_existing_room_lessons
            ):
                # Keep valid existing assignments fixed unless they are part of
                # an existing room/time collision. New lessons still see them
                # as occupied via the room-conflict constraints below.
                lesson_candidates = [current_room]
            else:
                lesson_candidates = eligible_rooms

        candidates[lesson.id] = lesson_candidates

    model = cp_model.CpModel()
    assign: dict[tuple[str, str], cp_model.IntVar] = {}
    unassigned: dict[str, cp_model.IntVar] = {}
    objective_terms = []

    # Every required lesson gets a room or is explicitly left unassigned.
    # An already-assigned lesson that does not require a room is preserved
    # unless this would conflict with a required lesson.
    for lesson in request.lessons:
        choices = []
        unassigned_var = model.new_bool_var(f"unassigned_{lesson.id}")
        unassigned[lesson.id] = unassigned_var
        choices.append(unassigned_var)

        if lesson.requires_room:
            objective_terms.append(100_000 * unassigned_var)
        elif lesson.current_room_id and candidates[lesson.id]:
            objective_terms.append(5_000 * unassigned_var)

        for room in candidates[lesson.id]:
            variable = model.new_bool_var(f"lesson_{lesson.id}_room_{room.id}")
            assign[(lesson.id, room.id)] = variable
            choices.append(variable)

            room_cost = 0
            if (
                lesson.required_room_types
                and not any(
                    _normalise(room.type) == _normalise(required_type)
                    for required_type in lesson.required_room_types
                )
            ):
                room_cost += 2_000
            if lesson.current_room_id and lesson.current_room_id != room.id:
                room_cost += 1_000
            room_cost += min(room.capacity - lesson.enrolled_students, 100)
            objective_terms.append(room_cost * variable)

        if not candidates[lesson.id]:
            model.add(unassigned_var == 1)

        model.add_exactly_one(choices)

    # Sweep-line conflict detection: only compare lessons whose intervals overlap.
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
            unassigned_count=sum(lesson.requires_room for lesson in request.lessons),
            not_required_count=sum(not lesson.requires_room for lesson in request.lessons),
            assignments=[
                RoomAssignment(
                    lesson_id=lesson.id,
                    room_id=None,
                    status="UNASSIGNED" if lesson.requires_room else "NOT_REQUIRED",
                    reason=(
                        "O solver não encontrou uma solução dentro do limite definido."
                        if lesson.requires_room
                        else "Esta aula está marcada como não necessitando de sala."
                    ),
                )
                for lesson in request.lessons
            ],
        )

    assignments: list[RoomAssignment] = []
    assigned_count = 0
    unassigned_count = 0
    not_required_count = 0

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
        elif not lesson.requires_room:
            not_required_count += 1
            assignments.append(
                RoomAssignment(
                    lesson_id=lesson.id,
                    room_id=None,
                    status="NOT_REQUIRED",
                    reason="Esta aula está marcada como não necessitando de sala.",
                )
            )
        else:
            unassigned_count += 1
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
        unassigned_count=unassigned_count,
        not_required_count=not_required_count,
        assignments=assignments,
    )


app = FastAPI(
    title="ISCTE Timetable Optimizer",
    version="0.2.0",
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
