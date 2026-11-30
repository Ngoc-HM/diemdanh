-- Lương KPI (đ/tháng) nhập riêng khi đã chính thức. Chia theo ngày công như
-- lương cơ bản; OT và bảo hiểm chỉ tính trên lương cơ bản. NULL = không có KPI.
ALTER TABLE "PayProfile" ADD COLUMN IF NOT EXISTS "kpiSalary" BIGINT;
ALTER TABLE "PayProfile" DROP CONSTRAINT IF EXISTS "PayProfile_kpiSalary_check";
ALTER TABLE "PayProfile" ADD CONSTRAINT "PayProfile_kpiSalary_check"
    CHECK ("kpiSalary" IS NULL OR "kpiSalary" >= 0);
