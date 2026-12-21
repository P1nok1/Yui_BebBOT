import { HrisRepository } from './HrisRepository.js';
import { SettingService } from '../setting/SettingService.js';

function pad(n) {
  return String(n).padStart(2, '0');
}

export function getLocalDateStr(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function getLocalDateTimeStr(date = new Date()) {
  return `${getLocalDateStr(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function getLocalTimeHHMM(date = new Date()) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function generateEmployeeCode(telegramUserId = null) {
  const suffix = telegramUserId
    ? String(telegramUserId).slice(-5)
    : String(Math.floor(10000 + Math.random() * 89999));
  return `EMP-${suffix}-${String(Date.now()).slice(-3)}`;
}

function parseSqlDateTime(str) {
  if (!str) return null;
  return new Date(String(str).replace(' ', 'T'));
}

export const HrisService = {
  async ensureEmployeeFromTelegram(tgUser) {
    let emp = await HrisRepository.findEmployeeByTelegramId(tgUser.id);
    if (emp) return emp;

    const fullName = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').trim() || tgUser.username || `User ${tgUser.id}`;
    emp = await HrisRepository.createEmployee({
      employeeCode: generateEmployeeCode(tgUser.id),
      telegramUserId: tgUser.id,
      telegramUsername: tgUser.username || null,
      fullName,
      department: 'General',
      position: 'Staff'
    });
    return emp;
  },

  async registerEmployeeTelegram(tgUser, rawText) {
    const parts = String(rawText || '').split('|').map((s) => s.trim());
    const fullName = parts[0] || [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ') || `User ${tgUser.id}`;
    const department = parts[1] || 'General';
    const position = parts[2] || 'Staff';

    const existing = await HrisRepository.findEmployeeByTelegramId(tgUser.id);
    if (existing) {
      return HrisRepository.updateEmployee(existing.id, {
        fullName,
        department,
        position,
        telegramUserId: tgUser.id,
        telegramUsername: tgUser.username || existing.telegram_username,
        status: existing.status
      });
    }

    return HrisRepository.createEmployee({
      employeeCode: generateEmployeeCode(tgUser.id),
      telegramUserId: tgUser.id,
      telegramUsername: tgUser.username || null,
      fullName,
      department,
      position
    });
  },

  async getTodayStatus(tgUser) {
    const emp = await HrisRepository.findEmployeeByTelegramId(tgUser.id);
    const today = getLocalDateStr();
    if (!emp) return { employee: null, attendance: null, date: today };
    const attendance = await HrisRepository.getAttendanceByEmployeeDate(emp.id, today);
    return { employee: emp, attendance, date: today };
  },

  async checkInTelegram(tgUser) {
    const emp = await this.ensureEmployeeFromTelegram(tgUser);
    const now = new Date();
    const today = getLocalDateStr(now);
    const existing = await HrisRepository.getAttendanceByEmployeeDate(emp.id, today);
    if (existing && existing.check_in_time) {
      return { ok: false, message: `You already checked in today (${existing.check_in_time}).`, attendance: existing, employee: emp };
    }

    const schedule = await SettingService.getWorkSchedule();
    const currentHHMM = getLocalTimeHHMM(now);
    const status = currentHHMM > schedule.workStartTime ? 'late' : 'present';
    const checkInTime = getLocalDateTimeStr(now);

    const attendance = await HrisRepository.insertCheckIn({
      employeeId: emp.id,
      dateStr: today,
      checkInTime,
      status,
      source: 'telegram'
    });

    return {
      ok: true,
      message: status === 'late'
        ? `Checked in (LATE) at ${currentHHMM}. Scheduled start: ${schedule.workStartTime}.`
        : `Checked in (PRESENT) at ${currentHHMM}. Have a productive day!`,
      attendance,
      employee: emp
    };
  },

  async breakStartTelegram(tgUser) {
    const emp = await this.ensureEmployeeFromTelegram(tgUser);
    const now = new Date();
    const today = getLocalDateStr(now);
    const existing = await HrisRepository.getAttendanceByEmployeeDate(emp.id, today);

    if (!existing || !existing.check_in_time) {
      return { ok: false, message: 'You need to check in (Hadir) first before starting a break.' };
    }
    if (existing.check_out_time) {
      return { ok: false, message: 'You have already checked out today.' };
    }
    if (existing.break_start_time) {
      return { ok: false, message: `Break already started at ${existing.break_start_time}.` };
    }

    const breakStartTime = getLocalDateTimeStr(now);
    await HrisRepository.updateBreakStart(existing.id, breakStartTime);
    return {
      ok: true,
      message: `Break started at ${getLocalTimeHHMM(now)}.`,
      attendance: await HrisRepository.getAttendanceByEmployeeDate(emp.id, today)
    };
  },

  async breakEndTelegram(tgUser) {
    const emp = await this.ensureEmployeeFromTelegram(tgUser);
    const now = new Date();
    const today = getLocalDateStr(now);
    const existing = await HrisRepository.getAttendanceByEmployeeDate(emp.id, today);

    if (!existing || !existing.break_start_time) {
      return { ok: false, message: 'No active break found. Click "Istirahat Start" first.' };
    }
    if (existing.break_end_time) {
      return { ok: false, message: `Break already ended (${existing.break_minutes} min).` };
    }

    const startDt = parseSqlDateTime(existing.break_start_time);
    const breakMinutes = Math.max(0, Math.round((now - startDt) / 60000));
    const breakEndTime = getLocalDateTimeStr(now);
    await HrisRepository.updateBreakEnd(existing.id, breakEndTime, breakMinutes);

    const schedule = await SettingService.getWorkSchedule();
    const overLimit = breakMinutes > schedule.breakDurationMinutes;
    return {
      ok: true,
      overLimit,
      breakMinutes,
      message: overLimit
        ? `Break ended at ${getLocalTimeHHMM(now)} (${breakMinutes} min). Warning: exceeded limit of ${schedule.breakDurationMinutes} min!`
        : `Break ended at ${getLocalTimeHHMM(now)} (${breakMinutes} min). Welcome back!`,
      attendance: await HrisRepository.getAttendanceByEmployeeDate(emp.id, today)
    };
  },

  async checkOutTelegram(tgUser) {
    const emp = await this.ensureEmployeeFromTelegram(tgUser);
    const now = new Date();
    const today = getLocalDateStr(now);
    const existing = await HrisRepository.getAttendanceByEmployeeDate(emp.id, today);

    if (!existing || !existing.check_in_time) {
      return { ok: false, message: 'You have not checked in today.' };
    }
    if (existing.check_out_time) {
      return { ok: false, message: `You already checked out at ${existing.check_out_time}.` };
    }

    let breakEndTime = null;
    let breakMinutes = Number(existing.break_minutes || 0);
    if (existing.break_start_time && !existing.break_end_time) {
      const breakStartDt = parseSqlDateTime(existing.break_start_time);
      breakMinutes = Math.max(0, Math.round((now - breakStartDt) / 60000));
      breakEndTime = getLocalDateTimeStr(now);
    }

    const checkInDt = parseSqlDateTime(existing.check_in_time);
    const grossMs = Math.max(0, now - checkInDt);
    const netMs = Math.max(0, grossMs - breakMinutes * 60000);
    const workHours = Number((netMs / 3600000).toFixed(2));
    const checkOutTime = getLocalDateTimeStr(now);

    await HrisRepository.updateCheckOut(existing.id, {
      checkOutTime,
      workHours,
      breakEndTime,
      breakMinutes: breakEndTime ? breakMinutes : null
    });

    return {
      ok: true,
      message: `Checked out at ${getLocalTimeHHMM(now)}. Net work hours: ${workHours}h (break: ${breakMinutes}m).`,
      attendance: await HrisRepository.getAttendanceByEmployeeDate(emp.id, today)
    };
  },

  async submitLeaveTelegram(tgUser, leaveType, reason) {
    const allowed = ['sick', 'permit', 'annual'];
    const normalized = String(leaveType || '').toLowerCase();
    if (!allowed.includes(normalized)) {
      throw new Error('Leave type must be one of: sick, permit, annual.');
    }
    const emp = await this.ensureEmployeeFromTelegram(tgUser);
    const today = getLocalDateStr();
    return HrisRepository.upsertLeaveOrManual({
      employeeId: emp.id,
      dateStr: today,
      status: normalized,
      notes: reason || '',
      source: 'telegram'
    });
  },

  async getDailyRecap(dateStr = null) {
    const targetDate = dateStr || getLocalDateStr();
    return HrisRepository.getAttendances({ date: targetDate });
  },

  async getMyAttendance(tgUser) {
    const emp = await HrisRepository.findEmployeeByTelegramId(tgUser.id);
    if (!emp) return [];
    const rows = await HrisRepository.getAttendances({ employeeId: emp.id });
    return rows.slice(0, 10);
  },

  async getAllEmployees() {
    return HrisRepository.getAllEmployees(false);
  },

  async createEmployeeWeb(payload) {
    const code = (payload.employee_code || '').trim() || generateEmployeeCode();
    return HrisRepository.createEmployee({
      employeeCode: code,
      telegramUserId: payload.telegram_user_id ? String(payload.telegram_user_id).trim() : null,
      telegramUsername: payload.telegram_username ? String(payload.telegram_username).trim().replace(/^@/, '') : null,
      fullName: String(payload.full_name || '').trim(),
      department: payload.department ? String(payload.department).trim() : 'General',
      position: payload.position ? String(payload.position).trim() : 'Staff',
      status: payload.status === 'inactive' ? 'inactive' : 'active'
    });
  },

  async updateEmployeeWeb(id, payload) {
    return HrisRepository.updateEmployee(id, {
      fullName: payload.full_name ? String(payload.full_name).trim() : null,
      department: payload.department ? String(payload.department).trim() : null,
      position: payload.position ? String(payload.position).trim() : null,
      telegramUserId: payload.telegram_user_id ? String(payload.telegram_user_id).trim() : null,
      telegramUsername: payload.telegram_username ? String(payload.telegram_username).trim().replace(/^@/, '') : null,
      status: payload.status || 'active'
    });
  },

  async deleteEmployeeWeb(id) {
    return HrisRepository.deleteEmployee(id);
  },

  async getAttendances(filters) {
    return HrisRepository.getAttendances(filters);
  },

  async recordManualAttendance(payload) {
    const dateStr = payload.attendance_date || getLocalDateStr();
    const checkInTime = payload.check_in_time ? `${dateStr} ${payload.check_in_time.slice(0, 5)}:00` : null;
    const checkOutTime = payload.check_out_time ? `${dateStr} ${payload.check_out_time.slice(0, 5)}:00` : null;
    const breakMinutes = Number(payload.break_minutes || 0);
    let workHours = 0;

    if (checkInTime && checkOutTime) {
      const grossMs = Math.max(0, parseSqlDateTime(checkOutTime) - parseSqlDateTime(checkInTime));
      workHours = Number((Math.max(0, grossMs - breakMinutes * 60000) / 3600000).toFixed(2));
    }

    return HrisRepository.upsertLeaveOrManual({
      employeeId: Number(payload.employee_id),
      dateStr,
      status: payload.status || 'present',
      notes: payload.notes || null,
      checkInTime,
      checkOutTime,
      breakMinutes,
      workHours,
      source: 'web'
    });
  },

  toCsv(rows) {
    const headers = ['Date', 'Code', 'Name', 'Department', 'Status', 'Check In', 'Break Start', 'Break End', 'Break (min)', 'Check Out', 'Work Hours', 'Source', 'Notes'];
    const escape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [headers.join(',')];
    for (const r of rows) {
      lines.push([
        r.attendance_date,
        r.employee_code,
        r.full_name,
        r.department,
        r.status,
        r.check_in_time,
        r.break_start_time,
        r.break_end_time,
        r.break_minutes,
        r.check_out_time,
        r.work_hours,
        r.source,
        r.notes
      ].map(escape).join(','));
    }
    return lines.join('\n');
  }
};
