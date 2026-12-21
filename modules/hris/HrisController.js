import { HrisService, getLocalDateStr } from './HrisService.js';

export const HrisController = {
  async index(req, res) {
    try {
      const filters = {
        date: req.query.date !== undefined ? req.query.date : getLocalDateStr(),
        employeeId: req.query.employee_id || '',
        status: req.query.status || ''
      };
      const [employees, attendances] = await Promise.all([
        HrisService.getAllEmployees(),
        HrisService.getAttendances({
          date: filters.date || null,
          employeeId: filters.employeeId || null,
          status: filters.status || null
        })
      ]);
      return res.render('hris/index', {
        title: 'HRIS Attendance — Bot Telegram',
        activePage: 'hris',
        employees,
        attendances,
        filters,
        message: req.query.msg || null,
        error: req.query.err || null
      });
    } catch (err) {
      return res.status(500).render('hris/index', {
        title: 'HRIS Attendance — Bot Telegram',
        activePage: 'hris',
        employees: [],
        attendances: [],
        filters: { date: getLocalDateStr(), employeeId: '', status: '' },
        error: err.message
      });
    }
  },

  async createEmployee(req, res) {
    try {
      if (!req.body.full_name) throw new Error('Full name is required.');
      await HrisService.createEmployeeWeb(req.body);
      return res.redirect('/hris?msg=Employee+created');
    } catch (err) {
      return res.redirect(`/hris?err=${encodeURIComponent(err.message)}`);
    }
  },

  async updateEmployee(req, res) {
    try {
      await HrisService.updateEmployeeWeb(req.params.id, req.body);
      return res.redirect('/hris?msg=Employee+updated');
    } catch (err) {
      return res.redirect(`/hris?err=${encodeURIComponent(err.message)}`);
    }
  },

  async deleteEmployee(req, res) {
    try {
      await HrisService.deleteEmployeeWeb(req.params.id);
      return res.redirect('/hris?msg=Employee+deleted');
    } catch (err) {
      return res.redirect(`/hris?err=${encodeURIComponent(err.message)}`);
    }
  },

  async manualAttendance(req, res) {
    try {
      await HrisService.recordManualAttendance(req.body);
      return res.redirect('/hris?msg=Attendance+saved');
    } catch (err) {
      return res.redirect(`/hris?err=${encodeURIComponent(err.message)}`);
    }
  },

  async exportCsv(req, res) {
    try {
      const rows = await HrisService.getAttendances({
        date: req.query.date || null,
        employeeId: req.query.employee_id || null,
        status: req.query.status || null
      });
      const csv = HrisService.toCsv(rows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="attendance_${req.query.date || 'all'}.csv"`);
      return res.send(csv);
    } catch (err) {
      return res.status(500).send(`Export failed: ${err.message}`);
    }
  }
};
