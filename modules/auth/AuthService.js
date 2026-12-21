import bcrypt from 'bcryptjs';
import { AuthRepository } from './AuthRepository.js';

export const AuthService = {
  async authenticate(username, password) {
    const cleanUsername = String(username || '').trim();
    if (!cleanUsername || !password) {
      throw new Error('Username and password are required.');
    }

    const user = await AuthRepository.findByUsername(cleanUsername);
    if (!user) {
      throw new Error('Invalid username or password.');
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      throw new Error('Invalid username or password.');
    }

    return {
      id: user.id,
      username: user.username,
      full_name: user.full_name,
      role: user.role,
      telegram_user_id: user.telegram_user_id
    };
  },

  async getProfile(id) {
    return AuthRepository.findById(id);
  }
};
