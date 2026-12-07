-- Index common timetable lookup and collision-validation paths.
CREATE INDEX "Lesson_scheduleId_date_idx" ON "Lesson"("scheduleId", "date");
CREATE INDEX "Lesson_scheduleId_startTime_idx" ON "Lesson"("scheduleId", "startTime");
CREATE INDEX "Lesson_scheduleId_professorId_startTime_idx" ON "Lesson"("scheduleId", "professorId", "startTime");
CREATE INDEX "Lesson_scheduleId_roomId_startTime_idx" ON "Lesson"("scheduleId", "roomId", "startTime");
CREATE INDEX "Lesson_scheduleId_shiftId_date_idx" ON "Lesson"("scheduleId", "shiftId", "date");
