from app.main import (
    LessonInput,
    RoomInput,
    RoomSolveRequest,
    TimedLessonInput,
    ShiftTimeSolveRequest,
    solve_room_allocations,
    solve_shift_time,
)


def test_overlapping_lessons_are_not_assigned_to_the_same_room():
    request = RoomSolveRequest(
        lessons=[
            LessonInput(
                id="lesson-a",
                start_time=100,
                end_time=200,
                enrolled_students=20,
            ),
            LessonInput(
                id="lesson-b",
                start_time=150,
                end_time=250,
                enrolled_students=25,
            ),
        ],
        rooms=[
            RoomInput(id="room-a", name="A", capacity=30, type="Normal"),
            RoomInput(id="room-b", name="B", capacity=40, type="Normal"),
        ],
    )

    result = solve_room_allocations(request)
    assignments = {item.lesson_id: item.room_id for item in result.assignments}

    assert result.assigned_count == 2
    assert assignments["lesson-a"] != assignments["lesson-b"]


def test_one_room_cannot_be_used_by_two_overlapping_lessons():
    request = RoomSolveRequest(
        lessons=[
            LessonInput(id="lesson-a", start_time=100, end_time=200, enrolled_students=20),
            LessonInput(id="lesson-b", start_time=150, end_time=250, enrolled_students=20),
        ],
        rooms=[RoomInput(id="room-a", name="A", capacity=30, type="Normal")],
    )

    result = solve_room_allocations(request)

    assert result.assigned_count == 1
    assert result.unassigned_count == 1
    assert sum(item.status == "UNASSIGNED" for item in result.assignments) == 1


def test_capacity_and_required_features_are_hard_constraints():
    request = RoomSolveRequest(
        lessons=[
            LessonInput(
                id="lesson-a",
                start_time=100,
                end_time=200,
                enrolled_students=35,
                required_features=["Computadores"],
            )
        ],
        rooms=[
            RoomInput(id="small-lab", name="Small", capacity=20, type="Laboratório", features=["Computadores"]),
            RoomInput(id="plain-room", name="Plain", capacity=40, type="Laboratório"),
            RoomInput(id="lab", name="Lab", capacity=40, type="Laboratório", features=["Computadores"]),
        ],
    )

    result = solve_room_allocations(request)

    assert result.assigned_count == 1
    assert result.assignments[0].room_id == "lab"


def test_type_preference_is_soft_when_no_matching_type_exists():
    request = RoomSolveRequest(
        lessons=[
            LessonInput(
                id="lesson-a",
                start_time=100,
                end_time=200,
                enrolled_students=20,
                required_room_types=["Laboratório"],
            )
        ],
        rooms=[RoomInput(id="room-a", name="A", capacity=30, type="Normal")],
    )

    result = solve_room_allocations(request)

    assert result.assigned_count == 1
    assert result.assignments[0].room_id == "room-a"


def test_existing_valid_room_is_preserved_when_possible():
    request = RoomSolveRequest(
        lessons=[
            LessonInput(
                id="lesson-a",
                start_time=100,
                end_time=200,
                enrolled_students=20,
                current_room_id="room-a",
            )
        ],
        rooms=[
            RoomInput(id="room-a", name="A", capacity=30, type="Normal"),
            RoomInput(id="room-b", name="B", capacity=50, type="Normal"),
        ],
    )

    result = solve_room_allocations(request)

    assert result.assignments[0].room_id == "room-a"


def test_lessons_that_do_not_require_a_room_are_not_counted_as_unassigned():
    request = RoomSolveRequest(
        lessons=[
            LessonInput(
                id="optional-a",
                start_time=100,
                end_time=200,
                enrolled_students=20,
                requires_room=False,
            ),
            LessonInput(
                id="required-a",
                start_time=100,
                end_time=200,
                enrolled_students=20,
                requires_room=True,
            ),
        ],
        rooms=[RoomInput(id="room-a", name="A", capacity=30, type="Normal")],
    )

    result = solve_room_allocations(request)
    by_lesson = {item.lesson_id: item for item in result.assignments}

    assert result.assigned_count == 1
    assert result.unassigned_count == 0
    assert result.not_required_count == 1
    assert by_lesson["optional-a"].status == "NOT_REQUIRED"
    assert by_lesson["optional-a"].room_id is None


def test_existing_room_is_preserved_for_a_lesson_marked_as_not_requiring_one():
    request = RoomSolveRequest(
        lessons=[
            LessonInput(
                id="optional-a",
                start_time=100,
                end_time=200,
                enrolled_students=20,
                requires_room=False,
                current_room_id="room-a",
            )
        ],
        rooms=[RoomInput(id="room-a", name="A", capacity=30, type="Normal")],
    )

    result = solve_room_allocations(request)

    assert result.assigned_count == 1
    assert result.not_required_count == 0
    assert result.assignments[0].room_id == "room-a"


def test_existing_room_with_wrong_type_can_be_reassigned():
    request = RoomSolveRequest(
        lessons=[
            LessonInput(
                id="lesson-a",
                start_time=100,
                end_time=200,
                enrolled_students=20,
                required_room_types=["Laboratório"],
                current_room_id="room-a",
            )
        ],
        rooms=[
            RoomInput(id="room-a", name="A", capacity=30, type="Normal"),
            RoomInput(id="room-b", name="B", capacity=30, type="Laboratório"),
        ],
    )

    result = solve_room_allocations(request)

    assert result.assigned_count == 1
    assert result.assignments[0].room_id == "room-b"


def test_shift_time_solver_chooses_smallest_valid_common_displacement():
    request = ShiftTimeSolveRequest(
        movable_lessons=[
            TimedLessonInput(
                id="split-b-monday",
                date_key="2026-12-07",
                start_time=1796634000000,  # 09:00 UTC
                end_time=1796641200000,    # 11:00 UTC
                shift_id="shift-b",
                professor_id="prof-a",
            ),
            TimedLessonInput(
                id="split-b-tuesday",
                date_key="2026-12-08",
                start_time=1796720400000,  # 09:00 UTC
                end_time=1796727600000,    # 11:00 UTC
                shift_id="shift-b",
                professor_id="prof-a",
            ),
        ],
        fixed_lessons=[
            TimedLessonInput(
                id="split-a-monday",
                date_key="2026-12-07",
                start_time=1796634000000,  # 09:00 UTC
                end_time=1796641200000,    # 11:00 UTC
                shift_id="shift-a",
                professor_id="prof-a",
            ),
            TimedLessonInput(
                id="split-a-tuesday",
                date_key="2026-12-08",
                start_time=1796720400000,  # 09:00 UTC
                end_time=1796727600000,    # 11:00 UTC
                shift_id="shift-a",
                professor_id="prof-a",
            ),
        ],
        min_delta_minutes=-120,
        max_delta_minutes=240,
        step_minutes=15,
        day_start_minute=480,
        day_end_minute=1320,
    )

    result = solve_shift_time(request)

    assert result.status == "OPTIMAL"
    assert result.delta_minutes == 120
    assert len(result.assignments) == 2
    assert all(item["start_time"] % 86_400_000 == 11 * 3_600_000 for item in result.assignments)


def test_shift_time_solver_checks_all_occurrences_using_the_same_offset():
    request = ShiftTimeSolveRequest(
        movable_lessons=[
            TimedLessonInput(
                id="monday",
                date_key="2026-12-07",
                start_time=1796634000000,
                end_time=1796641200000,
                shift_id="target",
                professor_id="prof-a",
            ),
            TimedLessonInput(
                id="tuesday",
                date_key="2026-12-08",
                start_time=1796720400000,
                end_time=1796727600000,
                shift_id="target",
                professor_id="prof-a",
            ),
        ],
        fixed_lessons=[
            TimedLessonInput(
                id="fixed-tuesday",
                date_key="2026-12-08",
                start_time=1796724000000,  # 10:00
                end_time=1796727600000,    # 11:00
                shift_id="other",
                professor_id="prof-a",
            ),
        ],
        min_delta_minutes=0,
        max_delta_minutes=240,
        step_minutes=15,
    )

    result = solve_shift_time(request)

    assert result.status == "OPTIMAL"
    assert result.delta_minutes == 120
    assert {item["lesson_id"] for item in result.assignments} == {"monday", "tuesday"}


def test_shift_time_solver_returns_infeasible_when_no_common_slot_exists():
    request = ShiftTimeSolveRequest(
        movable_lessons=[
            TimedLessonInput(
                id="target",
                date_key="2026-12-07",
                start_time=1796634000000,
                end_time=1796641200000,
                shift_id="target",
                professor_id="prof-a",
            )
        ],
        fixed_lessons=[
            TimedLessonInput(
                id="fixed",
                date_key="2026-12-07",
                start_time=1796634000000,
                end_time=1796641200000,
                shift_id="fixed",
                professor_id="prof-a",
            )
        ],
        min_delta_minutes=0,
        max_delta_minutes=0,
        step_minutes=15,
    )

    result = solve_shift_time(request)

    assert result.status == "INFEASIBLE"
    assert result.delta_minutes is None
    assert result.assignments == []


def test_shift_time_solver_rejects_slots_outside_daily_boundaries():
    request = ShiftTimeSolveRequest(
        movable_lessons=[
            TimedLessonInput(
                id="target",
                date_key="2026-12-07",
                start_time=1796662800000,  # 17:00 UTC
                end_time=1796670000000,    # 19:00 UTC
                shift_id="target",
                professor_id=None,
            )
        ],
        fixed_lessons=[],
        min_delta_minutes=240,
        max_delta_minutes=240,
        step_minutes=15,
        day_start_minute=480,
        day_end_minute=1320,
    )

    result = solve_shift_time(request)

    assert result.status == "INFEASIBLE"
    assert result.delta_minutes is None


def test_shift_time_solver_respects_student_class_conflicts():
    request = ShiftTimeSolveRequest(
        movable_lessons=[
            TimedLessonInput(
                id="target",
                date_key="2026-12-07",
                start_time=1796634000000,
                end_time=1796641200000,
                shift_id="target",
                class_names=["MEI1"],
            )
        ],
        fixed_lessons=[
            TimedLessonInput(
                id="fixed",
                date_key="2026-12-07",
                start_time=1796634000000,
                end_time=1796641200000,
                shift_id="other",
                class_names=["MEI1"],
            )
        ],
        min_delta_minutes=0,
        max_delta_minutes=120,
        step_minutes=15,
    )

    result = solve_shift_time(request)

    assert result.status == "OPTIMAL"
    assert result.delta_minutes == 120


def test_sibling_split_groups_can_run_in_parallel_when_resources_differ():
    request = ShiftTimeSolveRequest(
        movable_lessons=[
            TimedLessonInput(
                id="group-b",
                date_key="2026-12-07",
                start_time=1796634000000,
                end_time=1796641200000,
                shift_id="shift-b",
                professor_id="prof-b",
                room_id="room-b",
                class_names=["MEI1"],
                parent_shift_id="original-shift",
            )
        ],
        fixed_lessons=[
            TimedLessonInput(
                id="group-a",
                date_key="2026-12-07",
                start_time=1796634000000,
                end_time=1796641200000,
                shift_id="shift-a",
                professor_id="prof-a",
                room_id="room-a",
                class_names=["MEI1"],
                parent_shift_id="original-shift",
            )
        ],
        min_delta_minutes=0,
        max_delta_minutes=0,
        step_minutes=15,
    )

    result = solve_shift_time(request)

    assert result.status == "OPTIMAL"
    assert result.delta_minutes == 0


def test_unmapped_room_requirement_preserves_current_room_instead_of_guessing():
    request = RoomSolveRequest(
        lessons=[
            LessonInput(
                id="lesson-a",
                start_time=1796634000000,
                end_time=1796641200000,
                enrolled_students=20,
                room_requirement_unmapped=True,
                current_room_id="room-a",
            )
        ],
        rooms=[
            RoomInput(id="room-a", name="A", capacity=30, type="Normal"),
            RoomInput(id="room-b", name="B", capacity=30, type="Laboratório"),
        ],
    )

    result = solve_room_allocations(request)

    assert result.assigned_count == 1
    assert result.assignments[0].room_id == "room-a"


def test_unmapped_room_requirement_without_current_room_stays_unassigned():
    request = RoomSolveRequest(
        lessons=[
            LessonInput(
                id="lesson-a",
                start_time=1796634000000,
                end_time=1796641200000,
                enrolled_students=20,
                room_requirement_unmapped=True,
            )
        ],
        rooms=[
            RoomInput(id="room-a", name="A", capacity=30, type="Normal"),
            RoomInput(id="room-b", name="B", capacity=30, type="Laboratório"),
        ],
    )

    result = solve_room_allocations(request)

    assert result.assigned_count == 0
    assert result.unassigned_count == 1
    assert result.assignments[0].room_id is None
