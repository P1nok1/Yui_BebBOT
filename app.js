import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import session from 'express-session';
import { engine } from 'express-handlebars';
import routes from './routes/index.js';
import { initializeDatabase } from './database/init.js';
import { BotService } from './modules/bot/BotService.js';
import { VoiceWorkerClient } from './modules/music/VoiceWorkerClient.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.set('trust proxy', 1);

app.engine(
  'hbs',
  engine({
    extname: '.hbs',
    defaultLayout: 'main',
    layoutsDir: path.join(__dirname, 'views', 'layouts'),
    helpers: {
      eq: (a, b) => String(a) === String(b),
      isTrue: (v) => v === true || v === 1 || String(v).toLowerCase() === 'true',
      shortTime: (dt) => (dt ? String(dt).slice(11, 16) : '-')
    }
  })
);
app.set('view engine', 'hbs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.use(
  session({
    secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 24 * 60 * 60 * 1000
    }
  })
);

app.use((req, res, next) => {
  res.locals.currentUser = req.session?.user || null;
  next();
});

app.use('/', routes);

async function bootstrap() {
  try {
    await initializeDatabase();
  } catch (err) {
    console.error('[DB] Startup initialization warning:', err.message);
  }

  VoiceWorkerClient.startIfEnabled();

  const server = app.listen(PORT, () => {
    console.log(`[Server] Admin panel running at http://localhost:${PORT}`);
  });

  BotService.start().catch((err) => {
    console.error('[Bot] Startup error:', err.message);
  });

  const shutdown = async (signal) => {
    console.log(`\n[App] Shutting down (${signal})...`);
    await BotService.stop(signal);
    VoiceWorkerClient.stop();
    server.close(() => process.exit(0));
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap();
