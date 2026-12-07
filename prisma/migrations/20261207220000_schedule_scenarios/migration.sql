-- Add metadata and parent relationship for independent schedule scenarios.
ALTER TABLE "Schedule" ADD COLUMN "scenarioType" TEXT NOT NULL DEFAULT 'BASE';
ALTER TABLE "Schedule" ADD COLUMN "description" TEXT;
ALTER TABLE "Schedule" ADD COLUMN "parentScheduleId" TEXT REFERENCES "Schedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Schedule_parentScheduleId_idx" ON "Schedule"("parentScheduleId");
