import {
  openRegistrationMonth,
  isRegistrationOpen,
  registrationWindow,
  fullTimeWorkingDates,
  isSelfScheduled,
  standardWorkdays,
  isRestDayFor,
  DEFAULT_REGISTRATION_WINDOW,
  parseRegistrationWindow,
  validateRegistrationWindow,
} from "../lib/schedule.ts";
import { dayCellLabel, evaluateDay, pairPunches, parseLunchBreak, sumLateMinutes, isLateDay } from "../lib/attendance-rules.ts";
import { accountingCellLabel } from "../lib/attendance-export.ts";
import {
  computeOvertimeMinutes,
  overtimeDayType,
  overtimeRate,
  parseOvertimeConfig,
  validateOvertimeConfig,
  validatePlannedTimes,
  DEFAULT_OVERTIME_CONFIG,
} from "../lib/overtime.ts";
import { planWifiPunch, MAC_PATTERN } from "../lib/wifi-rules.ts";
import { finalDayLabel, validateFinalDay } from "../lib/final-rules.ts";
import {
  allocatePaidLeave,
  isOfficialForMonth,
  monthlyPaidLeave,
  annualLeaveForMonth,
  computePayroll,
  contractLabelForMonth,
  DEFAULT_PAY_PROFILE,
  insuranceAppliesInMonth,
  parsePayrollConfig,
  probationPortionForMonth,
  progressiveTax,
  validatePayrollConfig,
} from "../lib/payroll.ts";
import { vnDateTimeToUtc, weekdayLabel, daysInMonth, addMonths, parseTimeToMinutes } from "../lib/datetime.ts";
import {
  formatDuration,
  parseEntryTime,
  validateBoundary,
  validateContent,
} from "../lib/work-reports.ts";

import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  hotp,
  otpauthUrl,
  totp,
  verifyTotp,
} from "../lib/totp.ts";
import { summarizeUserAgent } from "../lib/security-labels.ts";
import { findMatchingCidr, ipInCidr, isLoopbackIp, normalizeCidr, parseIpv4, parsePunchNetwork } from "../lib/ip-match.ts";
import {
  attendanceEditNotice,
  composeNoticeEmail,
  dayMarkNotice,
  dayReviewNotice,
  describePunches,
  formatDateWithWeekday,
  overtimeNotice,
  shiftRequestNotice,
} from "../lib/employee-notice.ts";

let pass = 0, fail = 0;
const bad = [];
function check(name, ok, detail = "") {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; bad.push(`${name} ${detail}`); console.log(`  FAIL ${name} ${detail}`); }
}

// Mốc thời gian giả, tính theo giờ VN (UTC+7).
const at = (dateKey, time = "12:00") => vnDateTimeToUtc(dateKey, time);

console.log("\n== cửa sổ đăng ký lịch (mặc định 20 → hết tháng) ==");
const std = DEFAULT_REGISTRATION_WINDOW;
check("ngày 19/08 chưa mở", openRegistrationMonth(std, at("2026-08-19")) === null);
check("ngày 20/08 mở cho tháng 9", openRegistrationMonth(std, at("2026-08-20")) === "2026-09");
check("ngày 31/08 vẫn mở cho tháng 9", openRegistrationMonth(std, at("2026-08-31", "23:59")) === "2026-09");
check("ngày 01/09 đóng lại", openRegistrationMonth(std, at("2026-09-01")) === null);
check("ngày 20/12 mở cho tháng 1 năm sau", openRegistrationMonth(std, at("2026-12-20")) === "2027-01");
check("đúng tháng thì mở", isRegistrationOpen("2026-09", std, at("2026-08-25")) === true);
check("sai tháng thì đóng", isRegistrationOpen("2026-10", std, at("2026-08-25")) === false);
check("không đăng ký lùi tháng cũ", isRegistrationOpen("2026-08", std, at("2026-08-25")) === false);

const w = registrationWindow("2026-03", std);
check("cửa sổ tháng 3 = 20/02–28/02", w.opensOn === "2026-02-20" && w.closesOn === "2026-02-28", JSON.stringify(w));
const wLeap = registrationWindow("2024-03", std);
check("năm nhuận: 20/02–29/02", wLeap.closesOn === "2024-02-29", JSON.stringify(wLeap));

console.log("\n== cửa sổ đăng ký do admin đặt ==");
const shortWin = { openDay: 5, closeDay: 10 };
check("04/08 chưa tới ngày mở", openRegistrationMonth(shortWin, at("2026-08-04")) === null);
check("05/08 mở", openRegistrationMonth(shortWin, at("2026-08-05")) === "2026-09");
check("10/08 vẫn còn hạn", openRegistrationMonth(shortWin, at("2026-08-10", "23:59")) === "2026-09");
check("11/08 đã đóng dù còn trong tháng", openRegistrationMonth(shortWin, at("2026-08-11")) === null);
const shortWindow = registrationWindow("2026-09", shortWin);
check("cửa sổ 05/08–10/08", shortWindow.opensOn === "2026-08-05" && shortWindow.closesOn === "2026-08-10", JSON.stringify(shortWindow));

const lastDay = { openDay: 31, closeDay: 31 };
check("đặt ngày 31 thì tháng 2 lùi về 28", openRegistrationMonth(lastDay, at("2026-02-28")) === "2026-03");
check("tháng 2 ngày 27 chưa mở", openRegistrationMonth(lastDay, at("2026-02-27")) === null);
const febWindow = registrationWindow("2026-03", lastDay);
check("cửa sổ hiện đúng 28/02", febWindow.opensOn === "2026-02-28" && febWindow.closesOn === "2026-02-28", JSON.stringify(febWindow));
const oneDay = { openDay: 15, closeDay: 15 };
check("mở đúng một ngày", openRegistrationMonth(oneDay, at("2026-08-15")) === "2026-09" && openRegistrationMonth(oneDay, at("2026-08-16")) === null);

check('đọc "20-25" từ Settings', JSON.stringify(parseRegistrationWindow("20-25")) === JSON.stringify({ openDay: 20, closeDay: 25 }));
check("giá trị rỗng dùng mặc định", JSON.stringify(parseRegistrationWindow("")) === JSON.stringify(std));
check("giá trị hỏng dùng mặc định", JSON.stringify(parseRegistrationWindow("hai mươi")) === JSON.stringify(std));
check("ngày đóng trước ngày mở thì bỏ, dùng mặc định", JSON.stringify(parseRegistrationWindow("25-20")) === JSON.stringify(std));

check("ngày 0 không hợp lệ", validateRegistrationWindow({ openDay: 0, closeDay: 10 }) !== null);
check("ngày 32 không hợp lệ", validateRegistrationWindow({ openDay: 1, closeDay: 32 }) !== null);
check("số lẻ không hợp lệ", validateRegistrationWindow({ openDay: 1.5, closeDay: 10 }) !== null);
check("đóng trước mở bị chặn", (validateRegistrationWindow({ openDay: 10, closeDay: 5 }) ?? "").includes("Ngày đóng"));
check("1 → 31 hợp lệ", validateRegistrationWindow({ openDay: 1, closeDay: 31 }) === null);

console.log("\n== loại hợp đồng ==");
check("part_time tự đăng ký", isSelfScheduled("part_time"));
check("intern tự đăng ký", isSelfScheduled("intern"));
check("full_time không tự đăng ký", !isSelfScheduled("full_time"));

console.log("\n== lịch cố định full-time ==");
const sep = fullTimeWorkingDates("2026-09");
check("tháng 9/2026 có 22 ngày T2–T6", sep.length === 22, `(${sep.length})`);
check("không có thứ 7", !sep.some((d) => weekdayLabel(d) === "T7"));
check("không có chủ nhật", !sep.some((d) => weekdayLabel(d) === "CN"));
check("tháng 2/2024 nhuận có 29 ngày", daysInMonth("2024-02") === 29);
check("qua năm: 2026-12 + 1 = 2027-01", addMonths("2026-12", 1) === "2027-01");
check("lùi năm: 2026-01 - 1 = 2025-12", addMonths("2026-01", -1) === "2025-12");

console.log("\n== giờ vào/ra: 1 lần vào, nhiều lần ra ==");
const twoOuts = pairPunches([
  { type: "in", at: at("2026-09-01", "08:00"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "12:00"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "17:00"), withinRadius: true },
]);
check("ra 2 lần: tính theo lần muộn nhất = 9h", twoOuts.workedMinutes === 540, `(${twoOuts.workedMinutes}p)`);
check("giờ ra là lần bấm muộn nhất", twoOuts.lastOut.getTime() === at("2026-09-01", "17:00").getTime());
check("không đặt giờ nghỉ trưa thì không trừ gì", twoOuts.workedMinutes === 540 && twoOuts.lunchMinutes === 0);
const manyOuts = pairPunches([
  { type: "in", at: at("2026-09-01", "08:00"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "11:00"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "14:00"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "18:30"), withinRadius: true },
]);
check("ra 3 lần vẫn lấy lần cuối = 10.5h", manyOuts.workedMinutes === 630, `(${manyOuts.workedMinutes}p)`);
const openShift = pairPunches([{ type: "in", at: at("2026-09-01", "08:00"), withinRadius: true }]);
check("chỉ có vào, chưa ra -> ca đang mở", openShift.openSince !== null && openShift.workedMinutes === 0);
const dupIn = pairPunches([
  { type: "in", at: at("2026-09-01", "08:00"), withinRadius: true },
  { type: "in", at: at("2026-09-01", "09:00"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "17:00"), withinRadius: true },
]);
check("vào 2 lần (admin nhập tay): giữ lần sớm nhất = 9h", dupIn.workedMinutes === 540, `(${dupIn.workedMinutes}p)`);
const orphanOut = pairPunches([{ type: "out", at: at("2026-09-01", "17:00"), withinRadius: true }]);
check("chỉ có ra, không có vào = 0h", orphanOut.workedMinutes === 0);
const outBeforeIn = pairPunches([
  { type: "out", at: at("2026-09-01", "07:00"), withinRadius: true },
  { type: "in", at: at("2026-09-01", "08:00"), withinRadius: true },
]);
check("lần ra trước giờ vào không hợp lệ -> vẫn là ca mở", outBeforeIn.openSince !== null && outBeforeIn.workedMinutes === 0);
const unsorted = pairPunches([
  { type: "out", at: at("2026-09-01", "17:00"), withinRadius: true },
  { type: "in", at: at("2026-09-01", "08:00"), withinRadius: true },
]);
check("tự sắp xếp theo thời gian = 9h", unsorted.workedMinutes === 540, `(${unsorted.workedMinutes}p)`);

console.log("\n== xếp loại ngày công ==");
const ca = { id: "s1", code: "HC", name: "Hành chính", workStart: "08:00",
  workEnd: "17:00", minHours: 8, workdayValue: 1, sortOrder: 1, isDefaultFull: true };
const day = (punches, extra = {}) =>
  evaluateDay({ scheduled: [ca], punches, ...extra });

check("đủ giờ, đúng giờ = passed",
  day([{ type: "in", at: at("2026-09-01", "08:00"), withinRadius: true },
       { type: "out", at: at("2026-09-01", "17:00"), withinRadius: true }]).status === "passed");
check("muộn 4 phút vẫn passed (châm chước 5p)",
  day([{ type: "in", at: at("2026-09-01", "08:04"), withinRadius: true },
       { type: "out", at: at("2026-09-01", "17:04"), withinRadius: true }]).status === "passed");
const late = day([{ type: "in", at: at("2026-09-01", "08:30"), withinRadius: true },
                  { type: "out", at: at("2026-09-01", "17:30"), withinRadius: true }]);
check("muộn 30 phút = late", late.status === "late", `(${late.status})`);
check("tính đúng 25 phút muộn (30 - 5 châm chước)", late.lateMinutes === 25, `(${late.lateMinutes})`);
const caGrace = { ...ca, lateGraceMinutes: 15 };
const inGrace = evaluateDay({ scheduled: [caGrace], punches: [{ type: "in", at: at("2026-09-01", "08:14"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "17:14"), withinRadius: true }] });
check("ca cho muộn 15 phút: vào trễ 14 phút vẫn đúng giờ", inGrace.status === "passed" && inGrace.lateMinutes === 0, `(${inGrace.status} ${inGrace.lateMinutes})`);
const overGrace = evaluateDay({ scheduled: [caGrace], punches: [{ type: "in", at: at("2026-09-01", "08:20"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "17:20"), withinRadius: true }] });
check("ca cho muộn 15 phút: vào trễ 20 phút = muộn 5 phút", overGrace.status === "late" && overGrace.lateMinutes === 5, `(${overGrace.status} ${overGrace.lateMinutes})`);
check("phút muộn có dấu: muộn 25 = +25", late.arrivalMinutes === 25, `(${late.arrivalMinutes})`);
const early = day([{ type: "in", at: at("2026-09-01", "07:49"), withinRadius: true },
                   { type: "out", at: at("2026-09-01", "17:00"), withinRadius: true }]);
check("đến sớm 11 phút = -11 để bù trừ", early.arrivalMinutes === -11 && early.lateMinutes === 0, `(${early.arrivalMinutes})`);
const grace = day([{ type: "in", at: at("2026-09-01", "08:03"), withinRadius: true },
                   { type: "out", at: at("2026-09-01", "17:03"), withinRadius: true }]);
check("trong 5 phút châm chước = 0", grace.arrivalMinutes === 0, `(${grace.arrivalMinutes})`);
check("tổng phút muộn bù trừ: +25 và -11 = 14",
  sumLateMinutes([{ status: late.status, lateMinutes: late.lateMinutes, arrivalMinutes: late.arrivalMinutes },
                  { status: early.status, lateMinutes: early.lateMinutes, arrivalMinutes: early.arrivalMinutes }]) === 14);
const short = day([{ type: "in", at: at("2026-09-01", "08:00"), withinRadius: true },
                   { type: "out", at: at("2026-09-01", "15:00"), withinRadius: true }]);
check("thiếu giờ = insufficient", short.status === "insufficient", `(${short.status})`);
check("thiếu đúng 60 phút", short.missingMinutes === 60, `(${short.missingMinutes})`);
check("có lịch, không chấm = absent", day([]).status === "absent");
check("hôm nay đã vào, chưa ra = open",
  day([{ type: "in", at: at("2026-09-01", "08:00"), withinRadius: true }]).status === "open");
check("ngày đã qua mà không có giờ ra = missed_out",
  day([{ type: "in", at: at("2026-09-01", "08:00"), withinRadius: true }], { isPast: true }).status === "missed_out");
const missed = day([{ type: "in", at: at("2026-09-01", "08:00"), withinRadius: true }], { isPast: true });
check("quên checkout không tính giờ công", missed.workedMinutes === 0, `(${missed.workedMinutes}p)`);
check("quên checkout bị tính thiếu đủ ca", missed.missingMinutes === 480, `(${missed.missingMinutes})`);
check("quên checkout không phải ngày công hợp lệ",
  !["passed", "late"].includes(missed.status));
check("đăng ký nghỉ N = leave", day([], { leaveCode: "N" }).status === "leave");
check("admin chấm ốm O = sick", day([], { leaveCode: "O" }).status === "sick");
check("ngày nghỉ không đòi giờ công", day([], { leaveCode: "N" }).missingMinutes === 0);
check("ngày nghỉ không yêu cầu ca", day([], { leaveCode: "N" }).requiredMinutes === 0);
check("ngày ốm không phải ngày công hợp lệ",
  !["passed", "late"].includes(day([], { leaveCode: "O" }).status));
check("nghỉ đè lên cả trạng thái vắng",
  day([], { leaveCode: "N", isPast: true }).status === "leave");
check("ngày lễ không chấm = holiday", day([], { isHoliday: true }).status === "holiday");
check("ngày lễ không bị tính thiếu công", day([], { isHoliday: true }).missingMinutes === 0);
check("không lịch, không chấm = off",
  evaluateDay({ scheduled: [], punches: [] }).status === "off");
check("có lịch, chưa chấm công, ngày đã qua = vắng",
  evaluateDay({ scheduled: [ca], punches: [], isPast: true }).status === "absent");
{
  const otAbsent = evaluateDay({ scheduled: [ca], punches: [], isPast: true, approvedOvertime: true });
  check("có phiếu OT đã duyệt: ngày có lịch không chấm vẫn đủ công", otAbsent.status === "passed" && otAbsent.workdayValue === 1 && !otAbsent.needsReview);
  const otShort = evaluateDay({ scheduled: [ca], punches: [
    { type: "in", at: at("2026-09-01", "08:00"), withinRadius: true },
    { type: "out", at: at("2026-09-01", "09:00"), withinRadius: true },
  ], isPast: true, approvedOvertime: true });
  check("có phiếu OT đã duyệt: thiếu giờ thành đủ công", otShort.status === "passed" && otShort.missingMinutes === 0);
  check("có phiếu OT nhưng không có lịch: không cộng công", evaluateDay({ scheduled: [], punches: [], isPast: true, isRestDay: true, approvedOvertime: true }).workdayValue === 0);
  check("có phiếu OT ngày đã đăng ký nghỉ: vẫn là nghỉ", evaluateDay({ scheduled: [ca], punches: [], isPast: true, leaveCode: "N", approvedOvertime: true }).status === "leave");
}
const notYet = evaluateDay({ scheduled: [ca], punches: [], notYetDue: true });
check("có lịch, chưa chấm công, hôm nay / ngày sau = chưa tới (không tính vắng)",
  notYet.status === "upcoming" && notYet.workdayValue === 0 && notYet.missingMinutes === 0, `(${notYet.status})`);
check("ngày chưa tới để trống ô trong lưới", dayCellLabel(notYet) === "", `(${dayCellLabel(notYet)})`);
check("ngày lễ chưa tới vẫn là ngày lễ",
  evaluateDay({ scheduled: [ca], punches: [], notYetDue: true, isHoliday: true }).status === "holiday");
const unscheduled = evaluateDay({ scheduled: [], punches: [
    { type: "in", at: at("2026-09-01", "08:00"), withinRadius: true },
    { type: "out", at: at("2026-09-01", "17:00"), withinRadius: true }] });
check("không lịch mà có chấm = unscheduled", unscheduled.status === "unscheduled");
check("quên đăng ký nhưng vào ra đủ vẫn tính ngày công", unscheduled.countsAsWorkDay === true && unscheduled.workedMinutes === 540);
check("ngoài lịch mà chỉ có giờ vào thì chưa tính công",
  evaluateDay({ scheduled: [], punches: [
    { type: "in", at: at("2026-09-01", "08:00"), withinRadius: true }] }).countsAsWorkDay === false);
check("ngoài lịch mà chỉ có giờ ra mồ côi thì không tính công",
  evaluateDay({ scheduled: [], punches: [
    { type: "out", at: at("2026-09-01", "17:00"), withinRadius: true }] }).countsAsWorkDay === false);
check("đủ công là ngày công", day([{ type: "in", at: at("2026-09-01", "08:00"), withinRadius: true },
       { type: "out", at: at("2026-09-01", "17:00"), withinRadius: true }]).countsAsWorkDay === true);
check("đi muộn vẫn là ngày công", late.countsAsWorkDay === true);
check("thiếu giờ vẫn tính đủ công khi admin chưa xem", short.workdayValue === 1 && short.countsAsWorkDay === true, `(${short.workdayValue})`);
check("thiếu giờ được đánh dấu chờ xem lại", short.needsReview === true);
check("thiếu giờ chưa chốt: ô có dấu !", dayCellLabel(short).endsWith("!"), `(${dayCellLabel(short)})`);
check("admin đã chốt thì bỏ dấu !", !dayCellLabel({ ...short, reviewDecision: "exclude" }).endsWith("!") && !dayCellLabel({ ...short, reviewDecision: "count" }).endsWith("!"));
check("vắng không phải ngày công", day([]).countsAsWorkDay === false);
check("nghỉ N không phải ngày công", day([], { leaveCode: "N" }).countsAsWorkDay === false);
check("phát hiện bấm giờ ngoài bán kính",
  day([{ type: "in", at: at("2026-09-01", "08:00"), withinRadius: false },
       { type: "out", at: at("2026-09-01", "17:00"), withinRadius: true }]).outsideRadius === true);

const sang = { ...ca, id: "s2", code: "S", workStart: "08:00", workEnd: "12:00", minHours: 4, workdayValue: 0.5, sortOrder: 1 };
const chieu = { ...ca, id: "s3", code: "C", workStart: "13:00", workEnd: "17:00", minHours: 4, workdayValue: 0.5, sortOrder: 2 };
const both = evaluateDay({ scheduled: [sang, chieu], punches: [
  { type: "in", at: at("2026-09-01", "08:00"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "12:00"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "17:00"), withinRadius: true }] });
check("part-time 2 ca: vào 08:00 ra muộn nhất 17:00 = passed", both.status === "passed", `(${both.status})`);
check("part-time 2 ca hiện mã S+C", both.codes.join("+") === "S+C", `(${both.codes})`);
const onlyMorning = evaluateDay({ scheduled: [sang, chieu], punches: [
  { type: "in", at: at("2026-09-01", "08:00"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "12:00"), withinRadius: true }] });
check("đăng ký 2 ca chỉ làm 1 = thiếu giờ", onlyMorning.status === "insufficient", `(${onlyMorning.status})`);

console.log("\n== số công (x / x/2) ==");
const punchDay = (from, to, date = "2026-09-01") => [
  { type: "in", at: at(date, from), withinRadius: true },
  { type: "out", at: at(date, to), withinRadius: true }];
check("ca CN đủ giờ = 1 công", day(punchDay("08:00", "17:00")).workdayValue === 1);
check("S + C đủ giờ = 0,5 + 0,5 = 1 công", both.workdayValue === 1, `(${both.workdayValue})`);
const morningOnly = evaluateDay({ scheduled: [sang], punches: punchDay("08:00", "12:00") });
check("chỉ ca S đủ giờ = 0,5 công (x/2)", morningOnly.workdayValue === 0.5, `(${morningOnly.workdayValue})`);
const tangCa = { ...ca, id: "s5", code: "T", workStart: "18:00", workEnd: "21:00", minHours: 2.5, workdayValue: 0 };
check("ca tăng ca (số công 0) không cộng ngày công",
  evaluateDay({ scheduled: [tangCa], punches: punchDay("18:00", "21:00") }).workdayValue === 0);
check("đi muộn vẫn đủ số công của ca", late.workdayValue === 1);
const shortCounted = day(punchDay("08:00", "15:00"), { reviewDecision: "count" });
check("admin duyệt tính công: 1 công, hết chờ xem", shortCounted.workdayValue === 1 && shortCounted.needsReview === false);
const shortExcluded = day(punchDay("08:00", "15:00"), { reviewDecision: "exclude" });
check("admin chọn không tính: 0 công", shortExcluded.workdayValue === 0 && shortExcluded.countsAsWorkDay === false && shortExcluded.needsReview === false);
check("quyết định xem lại không áp cho ngày đủ giờ",
  day(punchDay("08:00", "17:00"), { reviewDecision: "exclude" }).workdayValue === 1);
check("vắng = 0 công", day([]).workdayValue === 0);
check("nghỉ N = 0 công (phép năm tính riêng ở bảng lương)", day([], { leaveCode: "N" }).workdayValue === 0);
check("ốm O = 0 công", day([], { leaveCode: "O" }).workdayValue === 0);
check("nghỉ lễ có lịch vẫn được tính công", day([], { isHoliday: true }).workdayValue === 1);
check("nghỉ lễ không có lịch thì không có công",
  evaluateDay({ scheduled: [], punches: [], isHoliday: true }).workdayValue === 0);
check("quên checkout = 0 công", missed.workdayValue === 0);
const unscheduledFull = evaluateDay({ scheduled: [], punches: punchDay("08:00", "17:00"), fullDayMinutes: 420 });
check("ngoài lịch đủ ngưỡng cả ngày = 1 công", unscheduledFull.workdayValue === 1, `(${unscheduledFull.workdayValue})`);
const unscheduledHalf = evaluateDay({ scheduled: [], punches: punchDay("08:00", "12:00"), fullDayMinutes: 420 });
check("ngoài lịch nửa buổi = 0,5 công", unscheduledHalf.workdayValue === 0.5, `(${unscheduledHalf.workdayValue})`);
check("full-time đi làm ngày nghỉ không có lịch = 0 công (phải làm phiếu OT)",
  evaluateDay({ scheduled: [], punches: punchDay("08:00", "17:00"), isRestDay: true }).workdayValue === 0);

console.log("\n== ngày công tháng ==");
check("tháng 9/2026 nghỉ T7+CN = 22 ngày công tháng", standardWorkdays("2026-09", [0, 6]) === 22, `(${standardWorkdays("2026-09", [0, 6])})`);
check("tháng 2/2026 nghỉ T7+CN = 20", standardWorkdays("2026-02", [0, 6]) === 20, `(${standardWorkdays("2026-02", [0, 6])})`);
check("chỉ nghỉ CN thì tháng 9/2026 = 26", standardWorkdays("2026-09", [0]) === 26, `(${standardWorkdays("2026-09", [0])})`);
check("full-time: thứ 7 là ngày nghỉ", isRestDayFor("full_time", "2026-09-05", [0, 6], false) === true);
check("full-time: ngày lễ là ngày nghỉ", isRestDayFor("full_time", "2026-09-02", [0, 6], true) === true);
check("full-time: thứ 3 thường là ngày làm", isRestDayFor("full_time", "2026-09-01", [0, 6], false) === false);
check("part-time tự đăng ký nên thứ 7 không phải ngày nghỉ", isRestDayFor("part_time", "2026-09-05", [0, 6], false) === false);

console.log("\n== nghỉ nửa ngày ==");
const leaveCfg = { daysPerYear: 12, maxCarryYears: 3, bonusEveryYears: 5 };
const twoHalves = annualLeaveForMonth({
  startDate: "2026-11-01", month: "2026-11", config: leaveCfg,
  leaveDates: [{ date: "2026-11-05", days: 0.5 }, { date: "2026-11-12", days: 0.5 }],
});
check("hai buổi nghỉ = 1 ngày phép có lương", twoHalves.paidDays === 1 && twoHalves.unpaidDays === 0, JSON.stringify(twoHalves));
const oneAndHalf = annualLeaveForMonth({
  startDate: "2026-11-01", month: "2026-11", config: leaveCfg,
  leaveDates: ["2026-11-05", { date: "2026-11-12", days: 0.5 }],
});
check("1 ngày + nửa ngày khi có 1 ngày phép: trả 1, nửa ngày không lương", oneAndHalf.paidDays === 1 && oneAndHalf.unpaidDays === 0.5, JSON.stringify(oneAndHalf));
const halfThenFull = annualLeaveForMonth({
  startDate: "2026-10-01", month: "2026-11", config: leaveCfg,
  leaveDates: [{ date: "2026-10-20", days: 0.5 }, "2026-11-05"],
});
check("nửa ngày tháng trước, còn 1,5 phép: tháng sau nghỉ 1 ngày được trả đủ", halfThenFull.paidDays === 1 && halfThenFull.balance === 0.5, JSON.stringify(halfThenFull));
const alloc = allocatePaidLeave([{ date: "2026-11-12", days: 1 }, { date: "2026-11-05", days: 0.5 }], 1);
check("phân phép theo thứ tự ngày, cắt nửa ngày cuối", JSON.stringify(alloc) === JSON.stringify([{ date: "2026-11-05", days: 0.5 }, { date: "2026-11-12", days: 0.5 }]), JSON.stringify(alloc));

console.log("\n== bù ngày nghỉ hưởng lương mỗi tháng ==");
check("làm 20/21 → bù 1", monthlyPaidLeave(21, 20, 1) === 1);
check("làm 20,5/21 → bù 0,5", monthlyPaidLeave(21, 20.5, 1) === 0.5);
check("làm 18/21 → chỉ bù tối đa 1", monthlyPaidLeave(21, 18, 1) === 1);
check("làm đủ 21 → không bù", monthlyPaidLeave(21, 21, 1) === 0);
check("làm dư (OT ngoài lịch) → không bù", monthlyPaidLeave(21, 22, 1) === 0);
check("thử việc hết 16/10: tháng 11 chính thức, tháng 10 chưa",
  isOfficialForMonth({ contractType: "probation", probationEndDate: "2026-10-16" }, "2026-11") &&
  !isOfficialForMonth({ contractType: "probation", probationEndDate: "2026-10-16" }, "2026-10"));
check("CTV không phải chính thức", !isOfficialForMonth({ contractType: "collaborator", probationEndDate: null }, "2026-11"));

console.log("\n== nhãn hợp đồng theo tháng ==");
const probProfile = { contractType: "probation", probationEndDate: "2026-10-16" };
check("tháng trước khi hết thử việc = Thử việc", contractLabelForMonth(probProfile, "2026-09") === "Thử việc");
check("tháng hết thử việc giữa chừng ghi ngày chính thức", contractLabelForMonth(probProfile, "2026-10") === "Thử việc → Chính thức từ 17/10");
check("tháng sau khi hết thử việc = Chính thức", contractLabelForMonth(probProfile, "2026-11") === "Chính thức");
check("hết thử việc đúng ngày cuối tháng: tháng đó vẫn Thử việc",
  contractLabelForMonth({ contractType: "probation", probationEndDate: "2026-10-31" }, "2026-10") === "Thử việc");
check("CTV giữ nguyên nhãn", contractLabelForMonth({ contractType: "collaborator", probationEndDate: null }, "2026-11") === "CTV");

console.log("\n== phút đi muộn ==");
check("chỉ cộng phút muộn ngày làm thông thường (bỏ vắng, lễ, ngoài lịch)",
  sumLateMinutes([
    { status: "late", lateMinutes: 15 },
    { status: "insufficient", lateMinutes: 10 },
    { status: "absent", lateMinutes: 99 },
    { status: "holiday", lateMinutes: 99 },
    { status: "unscheduled", lateMinutes: 99 },
    undefined,
  ]) === 25);

check("ngày vừa muộn vừa thiếu giờ vẫn tính 1 lần đi muộn", isLateDay({ status: "insufficient", lateMinutes: 10 }) === true);
check("ngày vắng không tính lần đi muộn", isLateDay({ status: "absent", lateMinutes: 10 }) === false);
check("đúng giờ không tính lần đi muộn", isLateDay({ status: "passed", lateMinutes: 0 }) === false);

console.log("\n== hoán đổi ngày làm kèm ngày lễ ==");
// Lễ T3 24/11/2026: nghỉ luôn T2 23/11, đi làm bù T7 28/11.
const swaps = { off: new Set(["2026-11-23"]), work: new Set(["2026-11-28"]) };
check("T2 nghỉ bù là ngày nghỉ", isRestDayFor("full_time", "2026-11-23", [0, 6], false, swaps) === true);
check("T7 làm bù là ngày làm", isRestDayFor("full_time", "2026-11-28", [0, 6], false, swaps) === false);
const novSwapped = fullTimeWorkingDates("2026-11", [0, 6], swaps);
check("lịch full-time: bỏ T2 23/11, thêm T7 28/11", !novSwapped.includes("2026-11-23") && novSwapped.includes("2026-11-28"));
check("hoán đổi cùng tháng: công chuẩn không đổi", standardWorkdays("2026-11", [0, 6], swaps) === standardWorkdays("2026-11", [0, 6]));
check("hoán đổi khác tháng: tháng có ngày nghỉ bù bớt 1 công",
  standardWorkdays("2026-11", [0, 6], { off: new Set(["2026-11-30"]), work: new Set(["2026-12-05"]) }) === standardWorkdays("2026-11", [0, 6]) - 1);
check("OT hệ số theo thứ, không theo hoán đổi: T7 làm bù vẫn T1", overtimeDayType(6, [0, 6], false) === "weekly_off");
check("OT hệ số theo thứ: T2 nghỉ bù vẫn T", overtimeDayType(1, [0, 6], false) === "weekday");

console.log("\n== làm thêm giờ (OT) ==");
check("thứ 3 thường = T (weekday)", overtimeDayType(2, [0, 6], false) === "weekday");
check("thứ 7 = T1 (ngày nghỉ tuần)", overtimeDayType(6, [0, 6], false) === "weekly_off");
check("lễ rơi vào CN vẫn là T2", overtimeDayType(0, [0, 6], true) === "holiday");
check("hệ số mặc định 150 / 200 / 300",
  overtimeRate(DEFAULT_OVERTIME_CONFIG, "weekday") === 150 &&
  overtimeRate(DEFAULT_OVERTIME_CONFIG, "weekly_off") === 200 &&
  overtimeRate(DEFAULT_OVERTIME_CONFIG, "holiday") === 300);
check("cấu hình hỏng thì về mặc định", parseOvertimeConfig("{bừa").weekdayRate === 150);
check("cấu hình đọc được giá trị admin đặt", parseOvertimeConfig('{"weekdayRate":175,"weeklyOffRate":200,"holidayRate":300,"hoursPerDay":8}').weekdayRate === 175);
check("chặn hệ số dưới 100%", validateOvertimeConfig({ ...DEFAULT_OVERTIME_CONFIG, weekdayRate: 90 }) !== null);
check("chặn giờ chuẩn 0", validateOvertimeConfig({ ...DEFAULT_OVERTIME_CONFIG, hoursPerDay: 0 }) !== null);
check("giờ dự kiến hợp lệ", validatePlannedTimes("18:00", "21:00") === null);
check("chặn giờ kết thúc trước bắt đầu", validatePlannedTimes("21:00", "18:00") !== null);
check("chặn giờ sai dạng", validatePlannedTimes("6h", "21:00") !== null);
const caCN = { ...ca, code: "CN", workStart: "08:30", workEnd: "17:30", minHours: 7, workdayValue: 1 };
const otLunch = parseLunchBreak("12:00-13:30");
const ot = (dayType, scheduled, punches, extra = {}) => computeOvertimeMinutes({
  dayType, scheduled, punches, lunchBreak: otLunch, plannedStart: "18:00", plannedEnd: "21:00", ...extra });
check("số giờ OT = đúng khoảng giờ trên phiếu 18:00–21:00 = 3h",
  ot("weekday", [caCN], punchDay("08:30", "17:30")).minutes === 180);
check("không đọc chấm công: không bấm giờ vẫn là 3h", ot("weekday", [caCN], []).minutes === 180);
check("phiếu 20:00–23:59 = 239 phút (3,98h) dù về lúc 17:40",
  ot("weekday", [caCN], punchDay("10:07", "17:40"), { plannedStart: "20:00", plannedEnd: "23:59" }).minutes === 239);
const satMorning = ot("weekly_off", [], [], { plannedStart: "08:00", plannedEnd: "12:00" });
const satAfternoon = ot("weekly_off", [], [], { plannedStart: "13:30", plannedEnd: "17:00" });
check("thứ 7 hai phiếu sáng + chiều: 4h + 3,5h", satMorning.minutes === 240 && satAfternoon.minutes === 210, `(${satMorning.minutes}p + ${satAfternoon.minutes}p)`);
check("ngày lễ cũng theo giờ trên phiếu", ot("holiday", [caCN], [], { plannedStart: "08:00", plannedEnd: "12:00" }).minutes === 240);

console.log("\n== bảng lương (đối chiếu file kế toán T9/2026) ==");
const otConf = DEFAULT_OVERTIME_CONFIG;
const payConf = parsePayrollConfig("{}");
const noOt = { T: 0, T1: 0, T2: 0 };
const aiSupport = { allowanceId: "ai", name: "Hỗ trợ AI", mode: "monthly", taxable: true, amount: 300000 };
const pay = (profile, extra) => computePayroll({
  profile: { ...DEFAULT_PAY_PROFILE, ...profile }, config: payConf, overtimeConfig: otConf,
  standardWorkdays: 22, workdays: 0, paidLeaveDays: 0, overtimeMinutes: noOt, allowances: [], ...extra });
// Lương KPI: chia theo công như lương cơ bản; OT và BH chỉ tính trên lương cơ bản.
const kpiPay = pay({ baseSalary: 8800000, kpiSalary: 4400000, hasInsurance: true },
  { workdays: 20, overtimeMinutes: { ...noOt, T: 120 } });
check("KPI: lương cơ bản 8.800.000 × 20/22 = 8.000.000", kpiPay.earned === 8000000, `(${kpiPay.earned})`);
check("KPI: 4.400.000 × 20/22 = 4.000.000 (nghỉ là giảm KPI)", kpiPay.kpiEarned === 4000000, `(${kpiPay.kpiEarned})`);
check("KPI: OT 2 giờ × 150% tính trên lương cơ bản = 150.000", kpiPay.overtimeTotal === 150000, `(${kpiPay.overtimeTotal})`);
check("KPI: bảo hiểm 10,5% trên lương cơ bản = 924.000", kpiPay.insurance.total === 924000, `(${kpiPay.insurance.total})`);
check("KPI: tổng = 8tr + 4tr + 150k", kpiPay.gross === 12150000, `(${kpiPay.gross})`);
const kpiProbation = pay({ baseSalary: 8000000, kpiSalary: 4000000, contractType: "probation", probationPercent: 85 }, { workdays: 22 });
check("thử việc có KPI: 85% × (8tr + 4tr) = 10.200.000, không cộng KPI riêng",
  kpiProbation.appliedSalary === 10200000 && kpiProbation.kpiEarned === 0 && kpiProbation.gross === 10200000,
  `(${kpiProbation.appliedSalary} ${kpiProbation.kpiEarned} ${kpiProbation.gross})`);
// Dòng 1 file kế toán: CTV, đơn giá 40.000đ/công, 14 công, hỗ trợ AI 300.000, khấu trừ 10%.
const ctvDaily = pay({ salaryType: "daily", baseSalary: 40000, contractType: "collaborator" },
  { workdays: 14, allowances: [aiSupport] });
check("CTV theo ngày: thành tiền 40.000 × 14 = 560.000", ctvDaily.earned === 560000, `(${ctvDaily.earned})`);
check("CTV theo ngày: tổng 860.000", ctvDaily.gross === 860000, `(${ctvDaily.gross})`);
check("CTV theo ngày: thuế 10% = 86.000", ctvDaily.tax === 86000, `(${ctvDaily.tax})`);
check("CTV theo ngày: thực nhận 774.000 (khớp file)", ctvDaily.net === 774000, `(${ctvDaily.net})`);
// Dòng 6: thử việc, lương 8.300.000, 85% = 7.055.000, 21/22 công.
const probation = pay({ baseSalary: 8300000, contractType: "probation", probationPercent: 85 }, { workdays: 21 });
check("thử việc: lương áp dụng 85% = 7.055.000", probation.appliedSalary === 7055000, `(${probation.appliedSalary})`);
check("thử việc: 7.055.000 × 21/22 = 6.734.318 (khớp file)", probation.earned === 6734318, `(${probation.earned})`);
// Hết thử việc giữa tháng: 10tr, 85%. 12 công đến hết ngày kết thúc theo
// 8.500.000/22, 10 công sau đó theo 10.000.000/22. OT T 2 giờ: 1 giờ trong thử
// việc (lương giờ 85%), 1 giờ sau (100%), cùng nhân 150%.
const split = pay({ baseSalary: 10000000, contractType: "probation", probationPercent: 85 }, {
  workdays: 22,
  overtimeMinutes: { T: 120, T1: 0, T2: 0 },
  probationPortion: { workdays: 12, paidLeaveDays: 0, overtimeMinutes: { T: 60 } },
});
check("hết thử việc giữa tháng: 12 công 85% + 10 công 100% = 9.181.818", split.earned === 9181818, `(${split.earned})`);
check("hết thử việc giữa tháng: ghi số công thử việc = 12", split.probationWorkdays === 12, `(${split.probationWorkdays})`);
check(
  "hết thử việc giữa tháng: OT 1 giờ 85% + 1 giờ 100%, × 150% = 157.670",
  split.overtime[0]?.amount === 157670,
  `(${split.overtime[0]?.amount})`
);
check("thử việc: thuế 10% chỉ trên 12 công thử việc, không tính OT = 463.636", split.tax === 463636, `(${split.tax})`);
// File kế toán T10/2026, dòng Lê Tiến Thức: 12tr, 85%, 12 công thử việc + 10 công,
// OT 1.651.705 → thuế = 5.563.636 × 10% = 556.364, thực nhận 12.113.523.
const thuc = pay({ baseSalary: 12000000, contractType: "probation", probationPercent: 85, taxMode: "flat10" }, {
  workdays: 22,
  overtimeMinutes: { T: 1140, T1: 0, T2: 0 },
  probationPortion: { workdays: 12, paidLeaveDays: 0, overtimeMinutes: { T: 1140 } },
});
check("khớp kế toán: thuế thử việc không tính OT = 556.364", thuc.tax === 556364, `(${thuc.tax})`);
const wholeOt = pay({ baseSalary: 8300000, contractType: "probation" }, { workdays: 21, overtimeMinutes: { T: 120, T1: 0, T2: 0 } });
check("thử việc cả tháng có OT: thuế 10% chỉ trên thành tiền", wholeOt.tax === Math.round(wholeOt.earned * 0.1), `(${wholeOt.tax})`);
// File kế toán T10/2026, dòng Vũ Minh Hoàn: lương 8tr, thử việc mức cố định
// 7.000.000; 9 công thử việc + 10 công, OT 32 giờ quy đổi theo lương thử việc.
const hoan = pay({ baseSalary: 8000000, contractType: "probation", probationSalary: 7000000, taxMode: "flat10" }, {
  workdays: 19,
  overtimeMinutes: { T: 1280, T1: 0, T2: 0 },
  probationPortion: { workdays: 9, paidLeaveDays: 0, overtimeMinutes: { T: 1280 } },
});
check("khớp kế toán Hoàn: thành tiền 2.863.636 + 3.636.364 = 6.500.000", hoan.earned === 6500000, `(${hoan.earned})`);
check("khớp kế toán Hoàn: OT 32 giờ quy đổi theo lương 7tr = 1.272.727", hoan.overtimeTotal === 1272727, `(${hoan.overtimeTotal})`);
check("khớp kế toán Hoàn: thuế 10% phần thử việc = 286.364", hoan.tax === 286364, `(${hoan.tax})`);
check("lương thử việc %: số lẻ 87,5% của 8tr = 7.000.000",
  pay({ baseSalary: 8000000, contractType: "probation", probationPercent: 87.5 }, {}).appliedSalary === 7000000);
const wholeProbation = pay({ baseSalary: 10000000, contractType: "probation" }, { workdays: 22 });
check("không có ngày kết thúc: cả tháng 85% = 8.500.000", wholeProbation.earned === 8500000 && wholeProbation.probationWorkdays === null, `(${wholeProbation.earned})`);

const octDates = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
const octDays = Object.fromEntries(octDates.map((date) => [date, { workdayValue: 1, overtime: date === "2026-10-17" || date === "2026-10-20" ? { code: "T", minutes: 60 } : null }]));
const portion17 = probationPortionForMonth({
  profile: { contractType: "probation", probationEndDate: "2026-10-17" },
  dates: octDates,
  days: octDays,
  paidLeaveDates: ["2026-10-05", "2026-10-25"],
});
check(
  "kết thúc thử việc 17/10: tính thử việc từ 1 đến hết 17/10",
  portion17?.workdays === 17 && portion17.paidLeaveDays === 1 && portion17.overtimeMinutes.T === 60,
  `(${JSON.stringify(portion17)})`
);
check(
  "kết thúc thử việc tháng trước: cả tháng 100%",
  probationPortionForMonth({ profile: { contractType: "probation", probationEndDate: "2026-09-30" }, dates: octDates, days: octDays, paidLeaveDates: [] })?.workdays === 0
);
check(
  "kết thúc thử việc từ cuối tháng trở đi: cả tháng thử việc",
  probationPortionForMonth({ profile: { contractType: "probation", probationEndDate: "2026-10-31" }, dates: octDates, days: octDays, paidLeaveDates: [] }) === null
);
check(
  "hợp đồng chính thức: bỏ qua ngày kết thúc thử việc",
  probationPortionForMonth({ profile: { contractType: "official", probationEndDate: "2026-10-17" }, dates: octDates, days: octDays, paidLeaveDates: [] }) === null
);
// Ví dụ thật: 12tr, thử việc 85% đến hết 17/10, khấu trừ 10%, đóng BH trên
// 6.023.000 từ 1/11. T10: 12 công thử việc (trừ 10% phần này) + 10 công 100%
// (không trừ thuế), chưa trừ BH. T11: đủ 100%, không thuế, chỉ trừ 10,5% BH.
const realProfile = {
  baseSalary: 12000000, contractType: "probation", probationPercent: 85, probationEndDate: "2026-10-17",
  taxMode: "flat10", hasInsurance: true, insuranceSalary: 6023000, insuranceStartDate: "2026-11-01",
};
const oct = pay(realProfile, {
  month: "2026-10", workdays: 22,
  probationPortion: { workdays: 12, paidLeaveDays: 0, overtimeMinutes: {} },
});
check("T10: thành tiền 12 công 85% + 10 công 100% = 11.018.182", oct.earned === 11018182, `(${oct.earned})`);
check("T10: thuế 10% chỉ trên phần thử việc 5.563.636 = 556.364", oct.tax === 556364, `(${oct.tax})`);
check("T10: chưa tới tháng đóng BH nên không trừ BH", oct.insurance.total === 0, `(${oct.insurance.total})`);
const nov = pay(realProfile, {
  month: "2026-11", workdays: 22,
  probationPortion: { workdays: 0, paidLeaveDays: 0, overtimeMinutes: {} },
});
check("T11: đủ 12.000.000, không trừ thuế", nov.earned === 12000000 && nov.tax === 0, `(${nov.earned} / ${nov.tax})`);
check("T11: chỉ trừ 10,5% BH trên 6.023.000 = 632.415", nov.insurance.total === 632415, `(${nov.insurance.total})`);
check("T11: thực nhận 11.367.585", nov.net === 11367585, `(${nov.net})`);
check("BH bắt đầu giữa tháng 15/11: trừ đủ tháng 11", insuranceAppliesInMonth({ hasInsurance: true, insuranceStartDate: "2026-11-15" }, "2026-11"));
check("BH bỏ trống ngày bắt đầu: trừ luôn", insuranceAppliesInMonth({ hasInsurance: true, insuranceStartDate: null }, "2026-09"));
// Dòng 7: CTV lương tháng 7.000.000, 14,5/22 công (có nửa ngày x/2).
const ctvMonthly = pay({ baseSalary: 7000000, contractType: "collaborator" }, { workdays: 14.5 });
check("CTV lương tháng: 7.000.000 × 14,5/22 = 4.613.636 (khớp file)", ctvMonthly.earned === 4613636, `(${ctvMonthly.earned})`);
check("CTV lương tháng: thực nhận = 90% (khớp 4.152.272)", ctvMonthly.net === 4152272, `(${ctvMonthly.net})`);
// Dòng 8: thử việc 12.000.000 → 10.200.000, 19,5/22.
const probation2 = pay({ baseSalary: 12000000, contractType: "probation" }, { workdays: 19.5 });
check("thử việc 12tr: 10.200.000 × 19,5/22 = 9.040.909 (khớp file)", probation2.earned === 9040909, `(${probation2.earned})`);

const withOt = pay({ baseSalary: 8800000 }, { workdays: 22, overtimeMinutes: { T: 180, T1: 480, T2: 60 } });
// lương ngày 400.000, lương giờ 50.000.
check("lương giờ = lương ngày ÷ 8 = 50.000", withOt.hourlyRate === 50000, `(${withOt.hourlyRate})`);
check("OT T 3h × 150% = 225.000", withOt.overtime.find((o) => o.code === "T")?.amount === 225000);
check("OT T1 8h × 200% = 800.000", withOt.overtime.find((o) => o.code === "T1")?.amount === 800000);
check("OT T2 1h × 300% = 150.000", withOt.overtime.find((o) => o.code === "T2")?.amount === 150000);
check("tổng = 8.800.000 + 1.175.000", withOt.gross === 9975000, `(${withOt.gross})`);
const july = pay({ baseSalary: 8800000 }, { standardWorkdays: 23, workdays: 23, overtimeMinutes: { T: 180, T1: 0, T2: 0 } });
check("tháng 23 công: làm đủ vẫn nhận đủ 8.800.000", july.earned === 8800000, `(${july.earned})`);
check("tháng 23 công: OT 3h tính trên lương ngày ÷ 23", july.overtime[0]?.amount === Math.round(8800000 / 23 / 8 * 3 * 1.5), `(${july.overtime[0]?.amount})`);

const leave = pay({ baseSalary: 8800000 }, { workdays: 20, paidLeaveDays: 2 });
check("2 ngày phép có lương: được trả như 22 công", leave.earned === 8800000 && leave.paidWorkdays === 22);
const prorated = pay({ baseSalary: 8800000 }, { workdays: 11, allowances: [
  { allowanceId: "a", name: "Gửi xe", mode: "prorated", taxable: false, amount: 200000 },
  { allowanceId: "b", name: "Ăn trưa", mode: "per_day", taxable: false, amount: 30000 }] });
check("hỗ trợ theo tỉ lệ: 200.000 × 11/22 = 100.000", prorated.allowances[0].amount === 100000);
check("hỗ trợ theo ngày: 30.000 × 11 = 330.000", prorated.allowances[1].amount === 330000);
check("khoản không chịu thuế không vào thu nhập tính thuế 10%", prorated.taxableIncome === prorated.earned, `(${prorated.taxableIncome})`);
check("không có công thì 0 đồng", pay({ baseSalary: 8800000 }, {}).net === 0);

const official = pay({ baseSalary: 30000000, taxMode: "progressive", hasInsurance: true, dependents: 1 }, { workdays: 22 });
check("BH 10,5% trên 30tr = 3.150.000", official.insurance.total === 3150000, `(${official.insurance.total})`);
// 30.000.000 - 3.150.000 - 15.500.000 - 6.200.000 = 5.150.000 → bậc 1 5% = 257.500
check("thu nhập tính thuế sau giảm trừ = 5.150.000", official.taxableIncome === 5150000, `(${official.taxableIncome})`);
check("thuế luỹ tiến bậc 1 = 257.500", official.tax === 257500, `(${official.tax})`);
check("thực nhận = 30tr - BH - thuế", official.net === 30000000 - 3150000 - 257500);
check("luỹ tiến qua nhiều bậc: 40tr = 500k + 2tr + 2tr = 4.500.000",
  progressiveTax(40000000, payConf.taxBrackets) === 4500000, `(${progressiveTax(40000000, payConf.taxBrackets)})`);
const otExempt = pay({ baseSalary: 30000000, taxMode: "progressive" }, { workdays: 22, overtimeMinutes: { T: 0, T1: 480, T2: 0 } });
check("luỹ tiến: phần OT vượt lương thường không chịu thuế",
  otExempt.taxableIncome === Math.max(0, 30000000 + Math.round(30000000 / 22) - 15500000), `(${otExempt.taxableIncome})`);
check("không khấu trừ thì thuế 0", pay({ baseSalary: 5000000, taxMode: "none" }, { workdays: 22 }).tax === 0);
check("ngưỡng khấu trừ 2tr: dưới ngưỡng không trừ",
  computePayroll({ profile: { ...DEFAULT_PAY_PROFILE, salaryType: "daily", baseSalary: 40000 }, config: { ...payConf, flatTaxThreshold: 2000000 },
    overtimeConfig: otConf, standardWorkdays: 22, workdays: 14, paidLeaveDays: 0, overtimeMinutes: noOt, allowances: [] }).tax === 0);
check("cấu hình lương hỏng thì về mặc định", parsePayrollConfig("{bừa").insurance.bhxh === 8);
check("chặn bậc thuế không tăng dần", validatePayrollConfig({ ...payConf, taxBrackets: [{ upTo: 30, rate: 5 }, { upTo: 10, rate: 10 }, { upTo: null, rate: 20 }] }) !== null);

console.log("\n== lương GROSS / NET ==");
const gross15 = pay({ baseSalary: 15000000, taxMode: "progressive", hasInsurance: true, insuranceSalary: 7100000 }, { workdays: 22 });
check("GROSS 15tr, BH trên 7,1tr: BH = 745.500", gross15.insurance.total === 745500, `(${gross15.insurance.total})`);
check("GROSS 15tr: dưới mức giảm trừ nên thuế 0, thực nhận 14.254.500", gross15.tax === 0 && gross15.net === 14254500, `(${gross15.net})`);
check("GROSS thì không có khoản bù", gross15.netGrossUp === 0 && gross15.targetNet === null);
const net15 = pay({ payBasis: "net", baseSalary: 15000000, taxMode: "progressive", hasInsurance: true, insuranceSalary: 7100000 }, { workdays: 22 });
check("NET 15tr: cầm về đúng 15.000.000", net15.net === 15000000, `(${net15.net})`);
check("NET 15tr: gross = 15.745.500 (công ty bù đúng phần BH)", net15.gross === 15745500 && net15.netGrossUp === 745500, `(${net15.gross})`);
const net30 = pay({ payBasis: "net", baseSalary: 30000000, taxMode: "progressive", hasInsurance: true, insuranceSalary: 7100000 }, { workdays: 22 });
// G - 745.500 - thuế = 30tr; thuế = 950.000 / 0,9 = 1.055.556 → G ≈ 31.801.056
check("NET 30tr có thuế luỹ tiến: cầm về đúng 30.000.000", net30.net === 30000000, `(${net30.net})`);
check("NET 30tr: gross ≈ 31.801.056 (bù BH + thuế)", Math.abs(net30.gross - 31801056) <= 2, `(${net30.gross})`);
const net30half = pay({ payBasis: "net", baseSalary: 30000000, taxMode: "progressive", hasInsurance: true, insuranceSalary: 7100000 }, { workdays: 11 });
check("NET nghỉ nửa tháng: cầm về 15tr (theo tỉ lệ công)", net30half.net === 15000000, `(${net30half.net})`);
const netCtv = pay({ payBasis: "net", baseSalary: 9000000, contractType: "collaborator", taxMode: "flat10" }, { workdays: 22 });
check("NET CTV khấu trừ 10%: gross = 10.000.000 để cầm về 9tr", netCtv.net === 9000000 && netCtv.gross === 10000000, `(${netCtv.gross} ${netCtv.net})`);
const netAllow = pay({ payBasis: "net", baseSalary: 9000000, contractType: "collaborator", taxMode: "flat10" }, { workdays: 22, allowances: [aiSupport] });
check("NET có hỗ trợ: hỗ trợ cũng là tiền cầm về (9,3tr)", netAllow.net === 9300000 && netAllow.targetNet === 9300000, `(${netAllow.net})`);

console.log("\n== phép năm ==");
const leaveConf = payConf.annualLeave;
const lv = (startDate, month, leaveDates) => annualLeaveForMonth({ startDate, month, leaveDates, config: leaveConf });
check("mỗi tháng cộng 1 ngày: vào làm tháng 9, nghỉ 1 ngày tháng 9 = có lương", lv("2026-09-01", "2026-09", ["2026-09-10"]).paidDays === 1);
check("nghỉ 2 ngày trong tháng đầu: 1 có lương, 1 không lương",
  lv("2026-09-01", "2026-09", ["2026-09-10", "2026-09-11"]).paidDays === 1 && lv("2026-09-01", "2026-09", ["2026-09-10", "2026-09-11"]).unpaidDays === 1);
const saved = lv("2026-01-01", "2026-06", ["2026-06-01", "2026-06-02", "2026-06-03"]);
check("không dùng thì cộng dồn: 6 tháng tích 6 ngày, nghỉ 3 còn 3", saved.paidDays === 3 && saved.balance === 3, `(${saved.paidDays}, ${saved.balance})`);
check("phép cộng dồn tối đa 3 năm (36 ngày + năm hiện tại)", lv("2020-01-01", "2026-12", []).balance <= 36 + 13, `(${lv("2020-01-01", "2026-12", []).balance})`);
const senior = lv("2020-01-01", "2025-12", []);
check("đủ 5 năm được thêm ngày phép (tích luỹ năm thứ 6 = 13 ngày)", senior.accrued > 72, `(${senior.accrued})`);
check("tháng trước ngày vào làm thì chưa có phép", lv("2026-09-15", "2026-08", []).balance === 0);

console.log("\n== ký hiệu bảng chấm công cho kế toán ==");
const cell = (status, codes, value, label = "") => ({ status, codes, workdayValue: value, label });
check("full-time một công = CN", accountingCellLabel(cell("passed", ["CN"], 1)) === "CN");
check("full-time nửa công = S", accountingCellLabel(cell("passed", ["S"], 0.5)) === "S");
check("part-time ghi mã ca", accountingCellLabel(cell("passed", ["S"], 0.5)) === "S");
check("part-time hai ca ghi S+C", accountingCellLabel(cell("passed", ["S", "C"], 1)) === "S+C");
check("ngày lễ = L", accountingCellLabel(cell("holiday", ["CN"], 1, "L")) === "L");
check("vắng giữ ký hiệu V", accountingCellLabel(cell("absent", ["CN"], 0, "V")) === "V");
check("thiếu giờ admin không tính giữ ký hiệu lưới", accountingCellLabel(cell("insufficient", ["CN"], 0, "CN!")) === "CN!");
check("ô ngày không ghi OT: CN+T thành CN",
  accountingCellLabel({ ...cell("passed", ["CN"], 1), overtime: { code: "T", minutes: 120 } }) === "CN");
check("ngày chỉ có OT để trống",
  accountingCellLabel({ ...cell("unscheduled", [], 0, "T1"), overtime: { code: "T1", minutes: 450 } }) === "");
check("ngày lễ có OT vẫn là L",
  accountingCellLabel({ ...cell("holiday", ["CN"], 1, "L"), overtime: { code: "T2", minutes: 60 } }) === "L");

console.log("\n== giờ nghỉ trưa ==");
const lunch = parseLunchBreak("12:00-13:30");
check("đọc chuỗi 12:00-13:30", lunch?.start === 720 && lunch?.end === 810, JSON.stringify(lunch));
check("chuỗi rỗng = không có nghỉ trưa", parseLunchBreak("") === null && parseLunchBreak(null) === null);
check("kết thúc trước bắt đầu = không hợp lệ", parseLunchBreak("13:00-12:00") === null);
check("sai dạng = không hợp lệ", parseLunchBreak("12h-13h") === null && parseLunchBreak("12:00") === null);
const withLunch = (inTime, outTime) => pairPunches([
  { type: "in", at: at("2026-09-01", inTime), withinRadius: true },
  { type: "out", at: at("2026-09-01", outTime), withinRadius: true }], lunch);
check("cả ngày 08:30–17:30 trừ 1,5h = 7,5h", withLunch("08:30", "17:30").workedMinutes === 450, `(${withLunch("08:30", "17:30").workedMinutes}p)`);
check("ghi nhận đã trừ 90 phút", withLunch("08:30", "17:30").lunchMinutes === 90);
check("ca sáng ra đúng 12:00 không bị trừ = 3,5h", withLunch("08:30", "12:00").workedMinutes === 210);
check("ra 12:45 chỉ trừ 45 phút", withLunch("08:30", "12:45").workedMinutes === 210, `(${withLunch("08:30", "12:45").workedMinutes}p)`);
check("vào 13:00 giữa giờ trưa chỉ trừ 30 phút", withLunch("13:00", "17:30").workedMinutes === 240, `(${withLunch("13:00", "17:30").workedMinutes}p)`);
check("ca chiều vào 13:30 không bị trừ = 4h", withLunch("13:30", "17:30").workedMinutes === 240);
check("tăng ca buổi tối không dính nghỉ trưa", withLunch("18:00", "21:00").workedMinutes === 180);

const caNgay = { ...ca, id: "s4", code: "CN", workStart: "08:30", workEnd: "17:30", minHours: 7 };
const fullDay = evaluateDay({ scheduled: [caNgay], lunchBreak: lunch, punches: [
  { type: "in", at: at("2026-09-01", "08:30"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "17:30"), withinRadius: true }] });
check("cả ngày 7,5h so với ngưỡng 7h = passed", fullDay.status === "passed" && fullDay.workedMinutes === 450, `(${fullDay.status}, ${fullDay.workedMinutes}p)`);
const shortDay = evaluateDay({ scheduled: [caNgay], lunchBreak: lunch, punches: [
  { type: "in", at: at("2026-09-01", "09:00"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "16:00"), withinRadius: true }] });
check("09:00–16:00 trừ trưa còn 5,5h = insufficient", shortDay.status === "insufficient" && shortDay.workedMinutes === 330, `(${shortDay.status}, ${shortDay.workedMinutes}p)`);
const sangMoi = { ...sang, workStart: "08:30", minHours: 3 };
const chieuMoi = { ...chieu, workStart: "13:30", workEnd: "17:30", minHours: 3.5 };
const twoShifts = evaluateDay({ scheduled: [sangMoi, chieuMoi], lunchBreak: lunch, punches: [
  { type: "in", at: at("2026-09-01", "08:30"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "17:00"), withinRadius: true }] });
check("S+C vào 08:30 ra 17:00: 8,5h - 1,5h = 7h >= 6,5h = passed", twoShifts.status === "passed" && twoShifts.workedMinutes === 420, `(${twoShifts.status}, ${twoShifts.workedMinutes}p)`);
const noLunchDay = evaluateDay({ scheduled: [caNgay], punches: [
  { type: "in", at: at("2026-09-01", "08:30"), withinRadius: true },
  { type: "out", at: at("2026-09-01", "17:30"), withinRadius: true }] });
check("không truyền nghỉ trưa thì tính trọn 9h", noLunchDay.workedMinutes === 540 && noLunchDay.lunchMinutes === 0);


console.log("\n== nội dung công việc hằng ngày ==");
const m = (time) => parseTimeToMinutes(time);
// start/end/nextEnd/now đều là giờ VN; nextEnd = null nghĩa là khoảng cuối ngày.
const boundary = (start, end, nextEnd = null, now = "18:00") =>
  validateBoundary({
    startMinutes: m(start),
    endMinutes: m(end),
    nextEndMinutes: nextEnd === null ? null : m(nextEnd),
    nowMinutes: m(now),
  });

check("khoảng hợp lệ 08:25–09:30", boundary("08:25", "09:30") === null, `(${boundary("08:25", "09:30")})`);
check("kết thúc bằng giờ bắt đầu bị chặn", boundary("08:25", "08:25") !== null);
check("kết thúc trước giờ bắt đầu bị chặn", boundary("09:30", "08:25") !== null);
check("không khai được giờ tương lai", boundary("08:25", "09:30", null, "09:00") !== null);
check("lệch đồng hồ 1 phút vẫn cho qua", boundary("08:25", "09:01", null, "09:00") === null);
check("sửa cv1 nuốt trọn cv2 thì báo lỗi", (boundary("08:25", "11:00", "10:30") ?? "").includes("khoảng kế tiếp"), `(${boundary("08:25", "11:00", "10:30")})`);
check("kết thúc đúng bằng cuối cv2 cũng bị chặn", boundary("08:25", "10:30", "10:30") !== null);
check("sửa cv1 co lại vẫn hợp lệ", boundary("08:25", "09:00", "10:30") === null);
check("nới cv1 sát cuối cv2 vẫn hợp lệ", boundary("08:25", "10:29", "10:30") === null);

check("nội dung quá ngắn bị chặn", validateContent("ok") !== null);
check("nội dung quá dài bị chặn", validateContent("x".repeat(1001)) !== null);
check("nội dung bình thường được nhận", validateContent("Viết báo cáo tuần") === null);

check('parse "08:25" = 505 phút', parseEntryTime("08:25") === 505);
check('parse "8:25" không hợp lệ', parseEntryTime("8:25") === null);
check('parse "24:00" không hợp lệ', parseEntryTime("24:00") === null);

check("65 phút hiện 1h05", formatDuration(65) === "1h05", `(${formatDuration(65)})`);
check("120 phút hiện 2h", formatDuration(120) === "2h", `(${formatDuration(120)})`);
check("45 phút hiện 45 phút", formatDuration(45) === "45 phút", `(${formatDuration(45)})`);

console.log("\n== TOTP / xác thực 2 lớp ==");
// Vector chuẩn RFC 6238 (SHA1, khoá ASCII "12345678901234567890").
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));
check("base32 khoá RFC", RFC_SECRET === "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", `(${RFC_SECRET})`);
check("base32 giải mã ngược", base32Decode(RFC_SECRET).toString() === "12345678901234567890");
check("TOTP t=59 = 287082", totp(RFC_SECRET, 59_000) === "287082", `(${totp(RFC_SECRET, 59_000)})`);
check("TOTP t=1111111109 = 081804", totp(RFC_SECRET, 1_111_111_109_000) === "081804");
check("TOTP t=1234567890 = 005924", totp(RFC_SECRET, 1_234_567_890_000) === "005924");
check("HOTP 8 số t=59 = 94287082", hotp(RFC_SECRET, 1, 8) === "94287082");

const t0 = 1_700_000_000_000;
const s0 = Math.floor(t0 / 30000);
const secret = generateTotpSecret();
check("khoá mới 32 ký tự base32 (160 bit)", /^[A-Z2-7]{32}$/.test(secret), `(${secret})`);
check("mã hiện tại hợp lệ, trả về bước", verifyTotp(secret, totp(secret, t0), { now: t0 }) === s0);
check("mã lệch -30 giây vẫn nhận", verifyTotp(secret, totp(secret, t0 - 30000), { now: t0 }) === s0 - 1);
check("mã lệch +30 giây vẫn nhận", verifyTotp(secret, totp(secret, t0 + 30000), { now: t0 }) === s0 + 1);
check("mã lệch 90 giây bị từ chối", verifyTotp(secret, totp(secret, t0 - 90000), { now: t0 }) === null);
check("mã đã dùng (bước <= minStep) bị từ chối", verifyTotp(secret, totp(secret, t0), { now: t0, minStep: s0 }) === null);
check("mã bước sau minStep vẫn nhận", verifyTotp(secret, totp(secret, t0 + 30000), { now: t0, minStep: s0 }) === s0 + 1);
check("mã có khoảng trắng vẫn nhận", verifyTotp(secret, totp(secret, t0).replace(/(\d{3})/, "$1 "), { now: t0 }) === s0);
check("mã không phải 6 số bị từ chối", verifyTotp(secret, "12345", { now: t0 }) === null && verifyTotp(secret, "abcdef", { now: t0 }) === null);
const url = otpauthUrl("Công ty A", "admin@x.vn", secret);
check("otpauth URL đúng định dạng", url.startsWith("otpauth://totp/") && url.includes(`secret=${secret}`) && url.includes("period=30"), `(${url})`);

console.log("\n== nhật ký bảo mật ==");
check("UA Chrome Windows", summarizeUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36") === "Chrome · Windows");
check("UA Cốc Cốc", summarizeUserAgent("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) coc_coc_browser/130.0 Chrome/130.0 CocCoc Safari/537.36").startsWith("Cốc Cốc"));
check("UA curl là công cụ", summarizeUserAgent("curl/8.7.1") === "Công cụ / script");

console.log("\n== email thông báo nhân viên ==");
check("ngày kèm thứ", formatDateWithWeekday("2026-10-08") === "08/10/2026 (T5)", `(${formatDateWithWeekday("2026-10-08")})`);
check("giờ vào ra xếp theo giờ", describePunches([{ type: "out", time: "17:30" }, { type: "in", time: "08:00" }]) === "Vào 08:00 · Ra 17:30");
check("không có giờ chấm công", describePunches([]) === "không có giờ chấm công");
const editNotice = attendanceEditNotice({ date: "2026-10-07", before: [{ type: "in", time: "08:05" }], after: [{ type: "in", time: "08:05" }, { type: "out", time: "17:30" }], note: "Quên checkout" });
check("sửa giờ: tiêu đề có ngày", editNotice.subject === "Giờ chấm công ngày 07/10 đã được điều chỉnh", `(${editNotice.subject})`);
check("sửa giờ: có trước / sau", editNotice.lines.includes("Trước: Vào 08:05") && editNotice.lines.includes("Sau: Vào 08:05 · Ra 17:30"));
check("sửa giờ: có ghi chú admin", editNotice.lines.includes("Ghi chú của quản trị viên: Quên checkout"));
check("sửa giờ: không ghi chú thì không có dòng ghi chú", !attendanceEditNotice({ date: "2026-10-07", before: [], after: [], note: null }).lines.some((line) => line.startsWith("Ghi chú")));
check("chấm ô: ốm", dayMarkNotice({ date: "2026-10-07", leaveCode: "O", sessions: [] }).lines.at(-1).includes("Ốm (O)"));
check("chấm ô: đổi ca", dayMarkNotice({ date: "2026-10-07", leaveCode: null, sessions: [{ code: "S", name: "Ca sáng" }, { code: "C", name: "Ca chiều" }] }).lines.at(-1).includes("Ca sáng (S) + Ca chiều (C)"));
check("chấm ô: xoá đánh dấu", dayMarkNotice({ date: "2026-10-07", leaveCode: null, sessions: [] }).lines.at(-1).startsWith("Đã bỏ đánh dấu"));
check("ngày thiếu giờ: không tính công", dayReviewNotice({ date: "2026-10-07", decision: "exclude" }).lines[0].endsWith("không tính công."));
const leaveNotice = shiftRequestNotice({ date: "2026-10-07", approved: false, requestedCodes: ["N"], adminNote: "Thiếu người" });
check("xin nghỉ bị từ chối: tiêu đề", leaveNotice.subject === "Yêu cầu xin nghỉ ngày 07/10 bị từ chối", `(${leaveNotice.subject})`);
check("đổi ca được duyệt: nêu ca mới", shiftRequestNotice({ date: "2026-10-07", approved: true, requestedCodes: ["S", "C"], adminNote: null }).lines[0].includes("sang S + C"));
const otNotice = overtimeNotice({ date: "2026-10-04", action: "approve", plannedStart: "08:00", plannedEnd: "12:00", hours: "3,5", code: "T1", rate: 200, adminNote: null });
check("OT duyệt: số giờ + hệ số", otNotice.subject === "Phiếu OT ngày 04/10 đã được duyệt" && otNotice.lines.includes("Số giờ tính lương: 3,5 giờ, loại T1 hệ số 200%."));
check("OT sửa giờ: tiêu đề riêng", overtimeNotice({ date: "2026-10-04", action: "update", plannedStart: "08:00", plannedEnd: "12:00", hours: "4", code: "T1", rate: 200, adminNote: null }).subject === "Số giờ OT ngày 04/10 đã được điều chỉnh");
const composed = composeNoticeEmail(editNotice, { name: "An", companyName: "Sao Mộc" });
check("email: tiền tố + lời chào + chỉ chỗ xem lại", composed.subject.startsWith("[Chấm công] ") && composed.text.startsWith("Chào An,") && composed.text.includes('mục "Lịch sử chấm công"'));
check("email: không có đường link nào", !/https?:|www\.|\/dashboard/i.test(composed.text), composed.text);

console.log("\n== chặn theo IP ==");
check("IPv4 hợp lệ", parseIpv4("192.168.1.26") === 3232235802);
check("IPv4 sai bị loại", [parseIpv4("256.1.1.1"), parseIpv4("1.2.3"), parseIpv4("::1"), parseIpv4("a.b.c.d")].every((value) => value === null));
check("chuẩn hoá dải: xoá phần host", normalizeCidr(" 192.168.1.77/24 ") === "192.168.1.0/24", `(${normalizeCidr(" 192.168.1.77/24 ")})`);
check("chuẩn hoá /32 về một IP", normalizeCidr("10.1.2.3/32") === "10.1.2.3");
check("chuẩn hoá: sai định dạng → null", [normalizeCidr("1.2.3.4/0"), normalizeCidr("1.2.3.4/33"), normalizeCidr("1.2.3.4/24/1"), normalizeCidr("")].every((value) => value === null));
check("IP trong dải /24", ipInCidr("192.168.1.255", "192.168.1.0/24") && !ipInCidr("192.168.2.0", "192.168.1.0/24"));
check("IP gateway Docker (Tailscale) không thuộc mạng văn phòng", !ipInCidr("172.19.0.1", "192.168.1.0/24"));
check("một IP chỉ khớp đúng nó", ipInCidr("192.168.1.26", "192.168.1.26") && !ipInCidr("192.168.1.27", "192.168.1.26"));
check("dải lớn /1", ipInCidr("255.255.255.255", "128.0.0.0/1") && !ipInCidr("127.255.255.255", "128.0.0.0/1"));
check("tìm dải khớp đầu tiên", findMatchingCidr("10.0.0.5", ["192.168.1.26", "10.0.0.0/8"]) === "10.0.0.0/8" && findMatchingCidr(null, ["0.0.0.0/1"]) === null);
check("cấu hình mạng chấm công mặc định", JSON.stringify(parsePunchNetwork('{"enabled":true,"ranges":["192.168.1.0/24"]}')) === JSON.stringify({ enabled: true, ranges: ["192.168.1.0/24"] }));
check("loopback là chính máy chủ", isLoopbackIp("127.0.0.1") && isLoopbackIp("::1") && !isLoopbackIp("192.168.1.28") && !isLoopbackIp(null));
check("bật mà không có dải hợp lệ thì coi như tắt", parsePunchNetwork('{"enabled":true,"ranges":["bừa"]}').enabled === false);

console.log("\n== chấm công tự động qua wifi ==");
{
  const t = (hhmm) => new Date(`2026-10-16T${hhmm}:00Z`);
  const p = (id, type, at, source = "gps") => ({ id, type, at: t(at), source });
  check("chưa có giờ vào → ghi giờ vào", planWifiPunch([], t("08:01")).action === "in");
  check("thấy máy trước giờ vào đã có → bỏ qua", planWifiPunch([p("a", "in", "08:00")], t("07:59")).action === "none");
  check("đã vào, chưa ra → thêm giờ ra wifi", planWifiPunch([p("a", "in", "08:00")], t("08:02")).action === "new_out");
  const moved = planWifiPunch([p("a", "in", "08:00"), p("w", "out", "12:00", "wifi")], t("17:30"));
  check("đã có giờ ra wifi → dời, không thêm dòng", moved.action === "move_out" && moved.punchId === "w");
  check("quét cũ hơn giờ ra wifi → bỏ qua", planWifiPunch([p("a", "in", "08:00"), p("w", "out", "12:00", "wifi")], t("11:00")).action === "none");
  check("nhân viên bấm ra 17:00, server còn thấy 17:30 → thêm giờ ra wifi", planWifiPunch([p("a", "in", "08:00"), p("m", "out", "17:00")], t("17:30")).action === "new_out");
  check("nhân viên bấm ra 17:00, quét lúc 16:50 → giữ giờ bấm", planWifiPunch([p("a", "in", "08:00"), p("m", "out", "17:00")], t("16:50")).action === "none");
  check("có cả ra wifi lẫn ra bấm tay → vẫn chỉ dời dòng wifi", planWifiPunch([p("a", "in", "08:00"), p("w", "out", "12:00", "wifi"), p("m", "out", "17:00")], t("17:30")).action === "move_out");
  check("MAC hợp lệ", MAC_PATTERN.test("1c:4d:89:ab:cd:ef") && !MAC_PATTERN.test("1C:4D:89:AB:CD:EF") && !MAC_PATTERN.test("1c:4d:89:ab:cd"));
}

console.log("\n== bảng công chốt ==");
check("ô chấm tay: mã ca", finalDayLabel({ status: "work", codes: [], workday: 1 }) === "CN" && finalDayLabel({ status: "work", codes: [], workday: 0.5 }) === "S" && finalDayLabel({ status: "work", codes: ["CN"], workday: 1 }) === "CN");
check("ô chấm tay: N O V L trống", ["leave", "sick", "absent", "holiday", "off"].map((status) => finalDayLabel({ status, codes: [], workday: 0 })).join(",") === "N,O,V,L,");
check("hợp lệ: 1 công", validateFinalDay({ status: "work", codes: [], workday: 1 }) === null);
check("sai: công lẻ 0,3", validateFinalDay({ status: "work", codes: [], workday: 0.3 }) !== null);
check("sai: có công mà 0", validateFinalDay({ status: "work", codes: [], workday: 0 }) !== null);
check("sai: trạng thái lạ", validateFinalDay({ status: "abc", codes: [], workday: 0 }) !== null);

console.log(`\n===== ${pass} đạt / ${fail} hỏng =====`);
if (bad.length) bad.forEach((f) => console.log(" -", f));
process.exit(fail === 0 ? 0 : 1);
