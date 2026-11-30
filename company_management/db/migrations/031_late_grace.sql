-- Số phút được phép đi muộn của từng ca: vào trễ không quá số phút này thì
-- không tính đi muộn. Mặc định 5 phút như trước.
ALTER TABLE "WorkSession" ADD COLUMN IF NOT EXISTS "lateGraceMinutes" INTEGER NOT NULL DEFAULT 5;
ALTER TABLE "WorkSession" DROP CONSTRAINT IF EXISTS "WorkSession_lateGraceMinutes_check";
ALTER TABLE "WorkSession" ADD CONSTRAINT "WorkSession_lateGraceMinutes_check"
    CHECK ("lateGraceMinutes" >= 0 AND "lateGraceMinutes" <= 240);
