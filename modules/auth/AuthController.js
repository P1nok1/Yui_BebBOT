import { AuthService } from './AuthService.js';

export const AuthController = {
  renderLogin(req, res) {
    if (req.session && req.session.user) {
      return res.redirect('/');
    }
    return res.render('auth/login', {
      title: 'Login — Bot Telegram Admin',
      layout: 'auth',
      error: req.query.error || null
    });
  },

  async login(req, res) {
    try {
      const { username, password } = req.body;
      const user = await AuthService.authenticate(username, password);
      req.session.user = user;
      return res.redirect('/');
    } catch (err) {
      return res.status(401).render('auth/login', {
        title: 'Login — Bot Telegram Admin',
        layout: 'auth',
        error: err.message
      });
    }
  },

  logout(req, res) {
    req.session.destroy(() => {
      res.clearCookie('connect.sid');
      res.redirect('/auth/login');
    });
  }
};
