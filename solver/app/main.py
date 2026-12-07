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
    room_requirement_unmapped: bool = False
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
        elif lesson.room_requirement_unmapped:
            # Do not invent a room requirement. Preserve an existing room if
            # its capacity is valid; otherwise leave the lesson unassigned for
            # manual review until the source request has been mapped.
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


class TimedLessonInput(BaseModel):
    id: str
    date_key: str
    start_time: int
    end_time: int
    shift_id: str
    professor_id: str | None = None
    room_id: str | None = None
    class_names: list[str] = Field(default_factory=list)
    parent_shift_id: str | None = None


class ShiftTimeSolveRequest(BaseModel):
    movable_lessons: list[TimedLessonInput]
    fixed_lessons: list[TimedLessonInput]
    min_delta_minutes: int = Field(default=-480, ge=-720, le=720)
    max_delta_minutes: int = Field(default=480, ge=-720, le=720)
    step_minutes: int = Field(default=15, ge=5, le=60)
    day_start_minute: int = Field(default=480, ge=0, le=1439)
    day_end_minute: int = Field(default=1320, ge=1, le=1440)
    max_time_seconds: int = Field(default=10, ge=1, le=60)


class ShiftTimeSolveResponse(BaseModel):
    status: str
    delta_minutes: int | None
    solver_time_seconds: float
    movable_lessons: int
    assignments: list[dict[str, int | str]]


def _intervals_overlap(
    first_start: int,
    first_end: int,
    second_start: int,
    second_end: int,
) -> bool:
    return first_start < second_end and second_start < first_end


def _lessons_share_resource(
    first: TimedLessonInput,
    second: TimedLessonInput,
) -> bool:
    sibling_split_groups = (
        first.parent_shift_id is not None
        and first.parent_shift_id == second.parent_shift_id
    )
    shared_class = (
        not sibling_split_groups
        and bool(
            {_normalise(name) for name in first.class_names}
            & {_normalise(name) for name in second.class_names}
        )
    )
    return (
        first.shift_id == second.shift_id
        or (
            first.professor_id is not None
            and first.professor_id == second.professor_id
        )
        or (
            first.room_id is not None
            and first.room_id == second.room_id
        )
        or shared_class
    )


def solve_shift_time(request: ShiftTimeSolveRequest) -> ShiftTimeSolveResponse:
    """Finds one common time displacement for a set of related lesson occurrences."""
    if not request.movable_lessons:
        raise ValueError("É necessário indicar pelo menos uma aula a deslocar.")

    lesson_ids = [lesson.id for lesson in request.movable_lessons]
    if len(lesson_ids) != len(set(lesson_ids)):
        raise ValueError("Os identificadores das aulas a deslocar têm de ser únicos.")

    fixed_ids = [lesson.id for lesson in request.fixed_lessons]
    if len(fixed_ids) != len(set(fixed_ids)) or set(lesson_ids).intersection(fixed_ids):
        raise ValueError("As aulas fixas têm de ser distintas das aulas a deslocar.")

    for lesson in [*request.movable_lessons, *request.fixed_lessons]:
        if lesson.end_time <= lesson.start_time:
            raise ValueError(f"Intervalo temporal inválido na aula {lesson.id}.")

    if request.min_delta_minutes > request.max_delta_minutes:
        raise ValueError("O intervalo de deslocamento mínimo/máximo é inválido.")
    if request.day_start_minute >= request.day_end_minute:
        raise ValueError("O período diário permitido é inválido.")

    candidates = list(
        range(
            request.min_delta_minutes,
            request.max_delta_minutes + 1,
            request.step_minutes,
        )
    )
    feasible_deltas: list[int] = []

    for delta in candidates:
        delta_ms = delta * 60_000
        shifted = [
            (
                lesson,
                lesson.start_time + delta_ms,
                lesson.end_time + delta_ms,
            )
            for lesson in request.movable_lessons
        ]

        # All occurrences of the target shift use the same displacement and
        # must remain within the same calendar day and the permitted day window.
        within_day = True
        for lesson, start, end in shifted:
            start_minute = (start - (start // 86_400_000) * 86_400_000) // 60_000
            end_minute = (end - (end // 86_400_000) * 86_400_000) // 60_000

            if (
                start // 86_400_000 != lesson.start_time // 86_400_000
                or end // 86_400_000 != lesson.end_time // 86_400_000
                or start_minute < request.day_start_minute
                or end_minute > request.day_end_minute
            ):
                within_day = False
                break

        if not within_day:
            continue

        collision = False

        # Do not place moved lessons over fixed lessons sharing a teacher,
        # room or student shift on the same calendar date.
        for moved, shifted_start, shifted_end in shifted:
            for fixed in request.fixed_lessons:
                if moved.date_key != fixed.date_key:
                    continue
                if not _lessons_share_resource(moved, fixed):
                    continue
                if _intervals_overlap(
                    shifted_start,
                    shifted_end,
                    fixed.start_time,
                    fixed.end_time,
                ):
                    collision = True
                    break
            if collision:
                break

        if collision:
            continue

        # Also protect against collisions between two moved occurrences
        # that happen on the same date.
        if not collision:
            for index, (first, first_start, first_end) in enumerate(shifted):
                for second, second_start, second_end in shifted[index + 1:]:
                    if first.date_key != second.date_key:
                        continue
                    if not _lessons_share_resource(first, second):
                        continue
                    if _intervals_overlap(
                        first_start,
                        first_end,
                        second_start,
                        second_end,
                    ):
                        collision = True
                        break
                if collision:
                    break

        if not collision:
            feasible_deltas.append(delta)

    if not feasible_deltas:
        return ShiftTimeSolveResponse(
            status="INFEASIBLE",
            delta_minutes=None,
            solver_time_seconds=0.0,
            movable_lessons=len(request.movable_lessons),
            assignments=[],
        )

    # CP-SAT chooses among feasible common offsets. The primary objective is
    # minimal timetable perturbation (absolute minutes); the secondary term
    # makes ties deterministic by preferring the earlier alternative.
    model = cp_model.CpModel()
    choice_vars = {
        delta: model.new_bool_var(f"delta_{delta}")
        for delta in feasible_deltas
    }
    model.add_exactly_one(list(choice_vars.values()))
    model.minimize(
        sum(
            (abs(delta) * 1441 + delta + 720) * variable
            for delta, variable in choice_vars.items()
        )
    )

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = request.max_time_seconds
    solver.parameters.num_search_workers = 1
    status = solver.solve(model)

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return ShiftTimeSolveResponse(
            status=solver.status_name(status),
            delta_minutes=None,
            solver_time_seconds=solver.wall_time,
            movable_lessons=len(request.movable_lessons),
            assignments=[],
        )

    selected_delta = next(
        delta
        for delta, variable in choice_vars.items()
        if solver.boolean_value(variable)
    )
    delta_ms = selected_delta * 60_000

    return ShiftTimeSolveResponse(
        status=solver.status_name(status),
        delta_minutes=selected_delta,
        solver_time_seconds=solver.wall_time,
        movable_lessons=len(request.movable_lessons),
        assignments=[
            {
                "lesson_id": lesson.id,
                "start_time": lesson.start_time + delta_ms,
                "end_time": lesson.end_time + delta_ms,
            }
            for lesson in request.movable_lessons
        ],
    )


@app.post("/solve/shift-time", response_model=ShiftTimeSolveResponse)
def solve_shift_time_endpoint(request: ShiftTimeSolveRequest) -> ShiftTimeSolveResponse:
    try:
        return solve_shift_time(request)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
