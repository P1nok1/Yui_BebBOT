import { query } from '../../db.js';

export const HrisRepository = {
  async getAllEmployees(activeOnly = false) {
    const sql = activeOnly
      ? "SELECT * FROM employees WHERE status = 'active' ORDER BY full_name ASC"
      : 'SELECT * FROM employees ORDER BY id DESC';
    return query(sql);
  },

  async findEmployeeById(id) {
    const rows = await query('SELECT * FROM employees WHERE id = ? LIMIT 1', [id]);
    return rows[0] || null;
  },

  async findEmployeeByTelegramId(telegramUserId) {
    const rows = await query('SELECT * FROM employees WHERE telegram_user_id = ? LIMIT 1', [String(telegramUserId)]);
    return rows[0] || null;
  },

  async findEmployeeByCode(code) {
    const rows = await query('SELECT * FROM employees WHERE employee_code = ? LIMIT 1', [code]);
    return rows[0] || null;
  },

  async createEmployee({ employeeCode, telegramUserId = null, telegramUsername = null, fullName, department = null, position = null, status = 'active' }) {
    const result = await query(
      `INSERT INTO employees (employee_code, telegram_user_id, telegram_username, full_name, department, position, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [employeeCode, telegramUserId ? String(telegramUserId) : null, telegramUsername, fullName, department, position, status]
    );
    return this.findEmployeeById(result.insertId);
  },

  async updateEmployee(id, { fullName, department, position, telegramUserId, telegramUsername, status }) {
    await query(
      `UPDATE employees
       SET full_name = COALESCE(?, full_name),
           department = ?,
           position = ?,
           telegram_user_id = ?,
           telegram_username = ?,
           status = COALESCE(?, status)
       WHERE id = ?`,
      [fullName, department || null, position || null, telegramUserId ? String(telegramUserId) : null, telegramUsername || null, status, id]
    );
    return this.findEmployeeById(id);
  },

  async deleteEmployee(id) {
    await query('DELETE FROM employees WHERE id = ?', [id]);
  },

  async getAttendanceByEmployeeDate(employeeId, dateStr) {
    const rows = await query(
      'SELECT * FROM attendances WHERE employee_id = ? AND attendance_date = ? LIMIT 1',
      [employeeId, dateStr]
    );
    return rows[0] || null;
  },

  async insertCheckIn({ employeeId, dateStr, checkInTime, status, notes = null, source = 'telegram' }) {
    await query(
      `INSERT INTO attendances (employee_id, attendance_date, check_in_time, status, notes, source)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [employeeId, dateStr, checkInTime, status, notes, source]
    );
    return this.getAttendanceByEmployeeDate(employeeId, dateStr);
  },

  async updateBreakStart(id, breakStartTime) {
    await query('UPDATE attendances SET break_start_time = ? WHERE id = ?', [breakStartTime, id]);
  },

  async updateBreakEnd(id, breakEndTime, breakMinutes) {
    await query('UPDATE attendances SET break_end_time = ?, break_minutes = ? WHERE id = ?', [breakEndTime, breakMinutes, id]);
  },

  async updateCheckOut(id, { checkOutTime, workHours, breakEndTime = null, breakMinutes = null }) {
    if (breakEndTime !== null && breakMinutes !== null) {
      await query(
        'UPDATE attendances SET check_out_time = ?, work_hours = ?, break_end_time = ?, break_minutes = ? WHERE id = ?',
        [checkOutTime, workHours, breakEndTime, breakMinutes, id]
      );
    } else {
      await query(
        'UPDATE attendances SET check_out_time = ?, work_hours = ? WHERE id = ?',
        [checkOutTime, workHours, id]
      );
    }
  },

  async upsertLeaveOrManual({ employeeId, dateStr, status, notes = null, checkInTime = null, checkOutTime = null, breakStartTime = null, breakEndTime = null, breakMinutes = 0, workHours = 0, source = 'web' }) {
    await query(
      `INSERT INTO attendances (employee_id, attendance_date, check_in_time, break_start_time, break_end_time, break_minutes, check_out_time, work_hours, status, notes, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         check_in_time = COALESCE(VALUES(check_in_time), check_in_time),
         break_start_time = COALESCE(VALUES(break_start_time), break_start_time),
         break_end_time = COALESCE(VALUES(break_end_time), break_end_time),
         break_minutes = VALUES(break_minutes),
         check_out_time = COALESCE(VALUES(check_out_time), check_out_time),
         work_hours = VALUES(work_hours),
         status = VALUES(status),
         notes = VALUES(notes),
         source = VALUES(source)`,
      [employeeId, dateStr, checkInTime, breakStartTime, breakEndTime, breakMinutes, checkOutTime, workHours, status, notes, source]
    );
    return this.getAttendanceByEmployeeDate(employeeId, dateStr);
  },

  async getAttendances({ date = null, employeeId = null, status = null } = {}) {
    const conditions = [];
    const params = [];

    if (date) {
      conditions.push('a.attendance_date = ?');
      params.push(date);
    }
    if (employeeId) {
      conditions.push('a.employee_id = ?');
      params.push(Number(employeeId));
    }
    if (status) {
      conditions.push('a.status = ?');
      params.push(status);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return query(
      `SELECT a.*, e.employee_code, e.full_name, e.department, e.position, e.telegram_username
       FROM attendances a
       JOIN employees e ON e.id = a.employee_id
       ${where}
       ORDER BY a.attendance_date DESC, a.check_in_time DESC, e.full_name ASC`,
      params
    );
  }
};
