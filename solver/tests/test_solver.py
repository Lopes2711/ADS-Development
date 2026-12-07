from app.main import LessonInput, RoomInput, RoomSolveRequest, solve_room_allocations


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
