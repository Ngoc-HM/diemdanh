import {
  formatMinutes,
  minutesOfDayVN,
  parseTimeToMinutes,
} from "@/lib/datetime";

export { ATTENDANCE_TIME_ZONE } from "@/lib/datetime";

/// Số phút được châm chước trước khi tính là đi muộn.
export const LATE_GRACE_MINUTES = 5;

export type SessionRule = {
  id: string;
  code: string;
  name: string;
  workStart: string;
  workEnd: string;
  minHours: number;
  /// Số phút được phép đi muộn; thiếu (dữ liệu cũ) thì dùng LATE_GRACE_MINUTES.
  lateGraceMinutes?: number;
  /// Số công của ca: 1 = một ngày (x), 0,5 = nửa ngày (x/2), 0 = không tính.
  workdayValue: number;
  sortOrder: number;
  isDefaultFull: boolean;
};

export type PunchInput = {
  type: string;
  at: Date;
  withinRadius: boolean;
};

/// Giờ nghỉ trưa chung của công ty, tính bằng phút từ 00:00 giờ VN. Nhân viên
/// chỉ bấm vào một lần buổi sáng và ra một lần buổi chiều, không bấm giờ cho
/// bữa trưa; phần thời gian rơi vào khoảng này được trừ khỏi giờ công.
export type LunchBreak = { start: number; end: number };

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/// Đọc chuỗi lưu trong Settings, dạng "12:00-13:30". Rỗng hoặc sai dạng thì
/// coi như công ty không đặt giờ nghỉ trưa.
export function parseLunchBreak(
  value: string | null | undefined
): LunchBreak | null {
  if (!value) return null;
  const parts = value.trim().split("-");
  if (parts.length !== 2) return null;
  const [startText, endText] = parts;
  if (!TIME_PATTERN.test(startText) || !TIME_PATTERN.test(endText)) return null;
  const start = parseTimeToMinutes(startText);
  const end = parseTimeToMinutes(endText);
  return start < end ? { start, end } : null;
}

export function formatLunchBreak(lunch: LunchBreak | null): string {
  return lunch
    ? `${formatMinutes(lunch.start)}-${formatMinutes(lunch.end)}`
    : "";
}

/// Số phút của khoảng vào–ra rơi vào giờ nghỉ trưa. Tính theo phút trong ngày
/// VN của giờ vào; ca kéo qua nửa đêm chỉ trừ bữa trưa của ngày vào ca.
export function lunchOverlapMinutes(
  firstIn: Date,
  lastOut: Date,
  lunch: LunchBreak | null
): number {
  if (!lunch) return 0;
  const inMinute = minutesOfDayVN(firstIn);
  const outMinute =
    inMinute + (lastOut.getTime() - firstIn.getTime()) / 60_000;
  return Math.max(
    0,
    Math.min(outMinute, lunch.end) - Math.max(inMinute, lunch.start)
  );
}

export type DayStatus =
  | "passed"
  | "late"
  | "insufficient"
  | "open"
  | "missed_out"
  | "leave"
  | "sick"
  | "absent"
  /// Có lịch, chưa chấm công, nhưng ngày chưa qua (hôm nay hoặc sắp tới): chưa
  /// được coi là vắng.
  | "upcoming"
  | "unscheduled"
  | "holiday"
  | "off";

/// Ngày làm việc thông thường (có ca, có đi làm) — chỉ những ngày này mới cộng
/// phút muộn; vắng, nghỉ, ốm, lễ, làm ngoài lịch không tính.
export const LATE_COUNTED_STATUSES: readonly DayStatus[] = [
  "passed",
  "late",
  "insufficient",
  "missed_out",
  "open",
];

/// Ngày có đi muộn: ngày làm việc thông thường có phút muộn (kể cả ngày vừa
/// muộn vừa thiếu giờ). Dùng chung để số lần và số phút muộn luôn khớp nhau.
export function isLateDay(cell: { status: string; lateMinutes: number } | undefined): boolean {
  return Boolean(
    cell && cell.lateMinutes > 0 && LATE_COUNTED_STATUSES.includes(cell.status as DayStatus)
  );
}

/// Tổng phút đi muộn của tháng, chỉ trên ngày làm việc thông thường, có bù
/// trừ: ngày đến sớm là số âm. Dùng chung cho bảng chấm công và file Excel
/// bảng lương để hai bên luôn khớp.
export function sumLateMinutes(
  cells: Iterable<{ status: string; lateMinutes: number; arrivalMinutes?: number } | undefined>
): number {
  let total = 0;
  for (const cell of cells) {
    if (cell && LATE_COUNTED_STATUSES.includes(cell.status as DayStatus)) {
      total += cell.arrivalMinutes ?? cell.lateMinutes;
    }
  }
  return total;
}

export const DAY_STATUS_LABELS: Record<DayStatus, string> = {
  passed: "Đủ công",
  late: "Đi muộn",
  insufficient: "Thiếu giờ",
  open: "Đang làm",
  missed_out: "Quên checkout",
  leave: "Nghỉ",
  sick: "Ốm",
  absent: "Vắng",
  upcoming: "Chưa tới",
  unscheduled: "Ngoài lịch",
  holiday: "Nghỉ lễ",
  off: "Không có lịch",
};

export type PairedPunches = {
  workedMinutes: number;
  /// Số phút nghỉ trưa đã trừ khỏi workedMinutes.
  lunchMinutes: number;
  firstIn: Date | null;
  lastOut: Date | null;
  /// Đã check-in nhưng chưa có lần check-out nào sau đó.
  openSince: Date | null;
};

/// Mỗi ngày chỉ có một lần check-in; nhân viên được bấm check-out nhiều lần và
/// hệ thống lấy lần muộn nhất làm giờ ra. Giờ công là khoảng từ lúc vào tới
/// lần ra muộn nhất, trừ đi phần rơi vào giờ nghỉ trưa (nếu công ty có đặt).
/// Không giới hạn giờ được bấm: vào lúc nào cũng được, ra lúc nào cũng được.
export function pairPunches(
  punches: PunchInput[],
  lunch: LunchBreak | null = null
): PairedPunches {
  const sorted = [...punches].sort((a, b) => a.at.getTime() - b.at.getTime());

  // Vào nhiều lần (do admin nhập tay) thì lấy lần sớm nhất.
  const firstIn = sorted.find((punch) => punch.type === "in")?.at ?? null;

  // Chỉ những lần ra sau giờ vào mới hợp lệ; lấy lần muộn nhất.
  const lastOut = firstIn
    ? (sorted
        .filter(
          (punch) =>
            punch.type === "out" && punch.at.getTime() > firstIn.getTime()
        )
        .at(-1)?.at ?? null)
    : null;

  const lunchMinutes =
    firstIn && lastOut ? lunchOverlapMinutes(firstIn, lastOut, lunch) : 0;
  const workedMinutes =
    firstIn && lastOut
      ? Math.max(
          0,
          (lastOut.getTime() - firstIn.getTime()) / 60_000 - lunchMinutes
        )
      : 0;

  return {
    workedMinutes,
    lunchMinutes,
    firstIn,
    lastOut,
    openSince: firstIn && !lastOut ? firstIn : null,
  };
}

/// Quyết định của admin cho ngày làm thiếu giờ (bảng DayReview).
export type ReviewDecision = "count" | "exclude";

export type DayEvaluation = {
  status: DayStatus;
  /// Số công của ngày (1 = x, 0,5 = x/2). Mọi chỗ cộng "ngày công" phải cộng
  /// số này thay vì đếm theo status.
  workdayValue: number;
  /// workdayValue > 0 — giữ cho những chỗ chỉ cần biết có công hay không.
  countsAsWorkDay: boolean;
  /// Ngày thiếu giờ mà admin chưa xem lại: vẫn tính đủ công, chờ admin quyết.
  needsReview: boolean;
  reviewDecision: ReviewDecision | null;
  /// Mã các ca đã đăng ký cho ngày này.
  codes: string[];
  workedMinutes: number;
  /// Số phút nghỉ trưa đã trừ khỏi workedMinutes.
  lunchMinutes: number;
  requiredMinutes: number;
  missingMinutes: number;
  lateMinutes: number;
  /// Phút muộn có dấu: dương = đi muộn (như lateMinutes), âm = đến sớm trước
  /// giờ bắt đầu ca, để cộng bù trừ với phút muộn. Chỉ có ở ngày chấm đủ vào/ra.
  arrivalMinutes?: number;
  earlyLeaveMinutes: number;
  firstIn: Date | null;
  lastOut: Date | null;
  openSince: Date | null;
  /// Có ít nhất một lần bấm giờ nằm ngoài bán kính cho phép.
  outsideRadius: boolean;
};

export type LeaveCode = "N" | "O";

/// Ngoài lịch: có đủ giờ vào lẫn giờ ra mới là đi làm — chỉ một lần ra mồ
/// côi thì không phải.
function workedUnscheduled(evaluation: {
  firstIn: Date | null;
  lastOut: Date | null;
}) {
  return evaluation.firstIn !== null && evaluation.lastOut !== null;
}

function sumWorkdayValue(scheduled: SessionRule[]) {
  return scheduled.reduce((total, rule) => total + (rule.workdayValue ?? 1), 0);
}

export function evaluateDay(input: {
  scheduled: SessionRule[];
  punches: PunchInput[];
  isHoliday?: boolean;
  /// Ngày đã kết thúc (trước hôm nay theo giờ VN). Ca còn mở của ngày đã qua
  /// là quên checkout, còn của hôm nay thì vẫn đang làm.
  isPast?: boolean;
  /// Hôm nay hoặc ngày sau: có lịch mà chưa chấm công thì là "chưa tới", chưa
  /// tính vắng (ngày chưa hết thì chưa biết người đó có đi hay không).
  notYetDue?: boolean;
  /// N = nhân viên đăng ký nghỉ, O = admin chấm ốm. Cả hai đều không yêu cầu
  /// giờ công và không được tính là một ngày công.
  leaveCode?: LeaveCode | null;
  /// Giờ nghỉ trưa của công ty; null = không trừ gì.
  lunchBreak?: LunchBreak | null;
  /// Ngày nghỉ của người này (ngày nghỉ hằng tuần / ngày lễ với full-time).
  /// Đi làm ngày nghỉ mà không có lịch thì không cộng công — muốn được trả
  /// phải làm phiếu OT.
  isRestDay?: boolean;
  /// Ngưỡng một ngày công cho ngày làm ngoài lịch: đủ số phút này là 1 công,
  /// ít hơn là 0,5. Mặc định 7 tiếng.
  fullDayMinutes?: number;
  reviewDecision?: ReviewDecision | null;
  /// Ngày có phiếu OT admin đã duyệt: duyệt OT là xác nhận hôm đó có đi làm,
  /// nên ngày có lịch mà máy ghi vắng / thiếu giờ / quên checkout vẫn tính đủ
  /// công theo lịch.
  approvedOvertime?: boolean;
}): DayEvaluation {
  const evaluation = evaluateDayByPunches(input);
  return input.approvedOvertime ? acceptApprovedOvertime(evaluation, input.scheduled) : evaluation;
}

/// Trạng thái máy chấm bị phiếu OT đã duyệt xác nhận lại là đi làm đủ.
const OVERRIDDEN_BY_OVERTIME: DayStatus[] = ["absent", "insufficient", "missed_out"];

export function acceptApprovedOvertime(
  evaluation: DayEvaluation,
  scheduled: SessionRule[]
): DayEvaluation {
  if (scheduled.length === 0 || !OVERRIDDEN_BY_OVERTIME.includes(evaluation.status)) {
    return evaluation;
  }
  const workdayValue = sumWorkdayValue(scheduled);
  return {
    ...evaluation,
    status: "passed",
    workdayValue,
    countsAsWorkDay: workdayValue > 0,
    needsReview: false,
    missingMinutes: 0,
    codes: scheduled.map((rule) => rule.code),
  };
}

function evaluateDayByPunches(input: Parameters<typeof evaluateDay>[0]): DayEvaluation {
  const {
    scheduled,
    punches,
    isHoliday = false,
    isPast = false,
    notYetDue = false,
    leaveCode = null,
    lunchBreak = null,
    isRestDay = false,
    fullDayMinutes = 7 * 60,
    reviewDecision = null,
  } = input;
  const paired = pairPunches(punches, lunchBreak);
  const outsideRadius = punches.some((punch) => !punch.withinRadius);

  const requiredMinutes = Math.round(
    scheduled.reduce((total, rule) => total + rule.minHours * 60, 0)
  );
  const codes = [...scheduled]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((rule) => rule.code);

  const scheduledValue = sumWorkdayValue(scheduled);

  /// Gắn số công vào kết quả xếp loại.
  const finish = (
    evaluation: Omit<
      DayEvaluation,
      "workdayValue" | "countsAsWorkDay" | "needsReview" | "reviewDecision"
    >
  ): DayEvaluation => {
    let workdayValue = 0;
    let needsReview = false;
    switch (evaluation.status) {
      case "passed":
      case "late":
        workdayValue = scheduledValue;
        break;
      case "insufficient":
        // Thiếu giờ vẫn tính đủ công cho tới khi admin chọn không tính.
        workdayValue = reviewDecision === "exclude" ? 0 : scheduledValue;
        needsReview = reviewDecision === null;
        break;
      case "holiday":
        // Nghỉ lễ vẫn hưởng lương: ngày lễ đã có lịch thì giữ nguyên công.
        workdayValue = scheduledValue;
        break;
      case "unscheduled":
        if (!isRestDay && workedUnscheduled(evaluation)) {
          workdayValue = evaluation.workedMinutes >= fullDayMinutes ? 1 : 0.5;
        }
        break;
      default:
        workdayValue = 0;
    }
    return {
      ...evaluation,
      workdayValue,
      countsAsWorkDay: workdayValue > 0,
      needsReview,
      reviewDecision: evaluation.status === "insufficient" ? reviewDecision : null,
    };
  };

  const base = {
    codes,
    workedMinutes: Math.round(paired.workedMinutes),
    lunchMinutes: Math.round(paired.lunchMinutes),
    requiredMinutes,
    firstIn: paired.firstIn,
    lastOut: paired.lastOut,
    openSince: paired.openSince,
    outsideRadius,
  };

  // Ngày đã đánh dấu nghỉ/ốm: không tính vắng, không đòi giờ công.
  if (leaveCode) {
    return finish({
      ...base,
      requiredMinutes: 0,
      status: leaveCode === "O" ? "sick" : "leave",
      missingMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
    });
  }

  if (punches.length === 0) {
    return finish({
      ...base,
      status: isHoliday
        ? "holiday"
        : scheduled.length === 0
          ? "off"
          : notYetDue
            ? "upcoming"
            : "absent",
      missingMinutes:
        scheduled.length > 0 && !isHoliday && !notYetDue ? requiredMinutes : 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
    });
  }

  // Đã vào ca mà không có lần ra nào. Hết ngày vẫn vậy thì là quên checkout:
  // không tính giờ công, chờ admin bổ sung giờ ra thủ công.
  if (paired.openSince !== null) {
    return finish({
      ...base,
      status: isPast ? "missed_out" : "open",
      missingMinutes:
        isPast && !isHoliday && scheduled.length > 0 ? requiredMinutes : 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
    });
  }

  // Có chấm công nhưng ngày đó không đăng ký ca nào (quên đăng ký). Vẫn tính
  // đủ ngày công theo giờ thực tế, không có ngưỡng để so; lưới tô vàng để
  // admin biết mà gán ca nếu cần mã ca cho bảng lương.
  if (scheduled.length === 0) {
    return finish({
      ...base,
      status: "unscheduled",
      missingMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
    });
  }

  const earliestStart = Math.min(
    ...scheduled.map((rule) => parseTimeToMinutes(rule.workStart))
  );
  const latestEnd = Math.max(
    ...scheduled.map((rule) => parseTimeToMinutes(rule.workEnd))
  );

  // Phút được phép đi muộn theo ca bắt đầu sớm nhất trong ngày.
  const firstRule = scheduled.find((rule) => parseTimeToMinutes(rule.workStart) === earliestStart);
  const lateGrace = firstRule?.lateGraceMinutes ?? LATE_GRACE_MINUTES;
  const lateMinutes = paired.firstIn
    ? Math.max(0, minutesOfDayVN(paired.firstIn) - earliestStart - lateGrace)
    : 0;
  const earlyLeaveMinutes = paired.lastOut
    ? Math.max(0, latestEnd - minutesOfDayVN(paired.lastOut))
    : 0;
  // Đến sớm: số phút trước giờ bắt đầu ca (ghi âm); trong 5 phút ân hạn = 0.
  const arrivalMinutes =
    lateMinutes > 0
      ? lateMinutes
      : paired.firstIn
        ? -Math.max(0, earliestStart - minutesOfDayVN(paired.firstIn))
        : 0;

  const workedMinutes = Math.round(paired.workedMinutes);
  const missingMinutes = Math.max(0, requiredMinutes - workedMinutes);

  let status: DayStatus;
  if (missingMinutes > 0) {
    status = "insufficient";
  } else if (lateMinutes > 0) {
    status = "late";
  } else {
    status = "passed";
  }

  return finish({
    ...base,
    status,
    missingMinutes,
    lateMinutes,
    arrivalMinutes,
    earlyLeaveMinutes,
  });
}

/// Số công để hiển thị: 21,5 · 22 · 0,5.
export function formatWorkdays(value: number): string {
  return value.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
}

export function minutesToHours(minutes: number): number {
  return Math.round((minutes / 60) * 10) / 10;
}

/// Ký hiệu hiển thị trong lưới tháng.
export function dayCellLabel(evaluation: DayEvaluation): string {
  const code = evaluation.codes.join("+");
  switch (evaluation.status) {
    case "passed":
      return code || "OK";
    case "late":
      return code ? `${code}*` : "*";
    case "insufficient":
      // Admin đã chốt (tính / không tính) thì bỏ dấu "!": hết cảnh báo.
      if (evaluation.reviewDecision) return code || "OK";
      return code ? `${code}!` : "!";
    case "open":
      return "…";
    case "missed_out":
      return "?";
    case "leave":
      return "N";
    case "sick":
      return "O";
    case "absent":
      return "V";
    case "upcoming":
      return "";
    case "unscheduled":
      return "NL";
    case "holiday":
      return "L";
    case "off":
    default:
      return "";
  }
}
