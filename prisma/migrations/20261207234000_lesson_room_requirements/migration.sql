-- Preserve course codes, class cohorts, exam capacity and lesson-level room requirements.
ALTER TABLE "Course" ADD COLUMN "courseCodes" TEXT;
ALTER TABLE "Shift" ADD COLUMN "className" TEXT;
ALTER TABLE "Room" ADD COLUMN "examCapacity" INTEGER;
ALTER TABLE "Lesson" ADD COLUMN "roomRequest" TEXT;
ALTER TABLE "Lesson" ADD COLUMN "requiredRoomTypes" TEXT;
ALTER TABLE "Lesson" ADD COLUMN "requiredFeatures" TEXT;
ALTER TABLE "Lesson" ADD COLUMN "requiresRoom" BOOLEAN NOT NULL DEFAULT true;
