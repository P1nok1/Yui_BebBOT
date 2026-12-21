import os
import sys
import asyncio
import logging
from pathlib import Path
from dotenv import load_dotenv
from aiohttp import web, ClientSession

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")


def configure_media_paths() -> None:
    """Ensure node_modules ffmpeg-static and ffprobe-static binaries are on PATH."""
    candidates = [ROOT_DIR / "node_modules" / "ffmpeg-static"]
    if sys.platform == "win32":
        candidates.append(ROOT_DIR / "node_modules" / "ffprobe-static" / "bin" / "win32" / "x64")
    else:
        candidates.append(ROOT_DIR / "node_modules" / "ffprobe-static" / "bin" / "linux" / "x64")
    existing = [str(p) for p in candidates if p.exists()]
    if existing:
        os.environ["PATH"] = os.pathsep.join(existing + [os.environ.get("PATH", "")])


configure_media_paths()

LOG_FILE = Path(__file__).resolve().parent / "worker.log"
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=[
        logging.StreamHandler(sys.stdout),
        logging.FileHandler(LOG_FILE, encoding="utf-8"),
    ],
)
logger = logging.getLogger("voice_worker")
logging.getLogger("pytgcalls").setLevel(logging.DEBUG)
logging.getLogger("ntgcalls").setLevel(logging.DEBUG)

API_ID = int(os.getenv("TELEGRAM_API_ID", "0") or "0")
API_HASH = os.getenv("TELEGRAM_API_HASH", "")
SESSION_STRING = os.getenv("TELEGRAM_SESSION_STRING", "")
WORKER_PORT = int(os.getenv("VOICE_WORKER_PORT", "3099") or "3099")
NODE_PORT = int(os.getenv("PORT", "3000") or "3000")
NODE_CALLBACK_URL = f"http://127.0.0.1:{NODE_PORT}/api/music/stream-ended"

if not (API_ID and API_HASH and SESSION_STRING):
    logger.error("Missing TELEGRAM_API_ID, TELEGRAM_API_HASH, or TELEGRAM_SESSION_STRING in .env")
    sys.exit(1)

from pyrogram import Client
from pytgcalls import PyTgCalls, filters
from pytgcalls.types import MediaStream, GroupCallConfig, ChatUpdate, AudioQuality

app = None
call_py = None

ready = False
assistant_id: int | None = None
assistant_username: str | None = None
active_chats: dict[int, dict] = {}
heartbeat_tasks: dict[int, asyncio.Task] = {}


async def notify_node_stream_ended(chat_id: int, reason: str = "stream_end") -> None:
    try:
        async with ClientSession() as session:
            await session.post(
                NODE_CALLBACK_URL,
                json={"chat_id": chat_id, "reason": reason},
                timeout=5,
            )
    except Exception as exc:
        logger.warning("Failed to notify Node stream-ended for %s: %s", chat_id, exc)


def stop_heartbeat(chat_id: int) -> None:
    task = heartbeat_tasks.pop(chat_id, None)
    if task:
        task.cancel()


async def playback_heartbeat(chat_id: int) -> None:
    last_time = -1
    try:
        while chat_id in active_chats:
            await asyncio.sleep(3)
            try:
                cur_time = await call_py.time(chat_id)
                active_chats[chat_id]["time"] = cur_time
                if cur_time == last_time and cur_time >= 0:
                    logger.warning("[HEARTBEAT] chat=%s stalled at %ss", chat_id, cur_time)
                else:
                    logger.info("[HEARTBEAT] chat=%s time=%ss", chat_id, cur_time)
                last_time = cur_time
            except Exception as exc:
                msg = str(exc)
                logger.warning("[HEARTBEAT] chat=%s error=%s", chat_id, msg)
                if "not in a call" in msg.lower():
                    logger.info("[HEARTBEAT] Stopping heartbeat for chat=%s (not in call)", chat_id)
                    active_chats.pop(chat_id, None)
                    heartbeat_tasks.pop(chat_id, None)
                    await notify_node_stream_ended(chat_id, "not_in_call")
                    return
    except asyncio.CancelledError:
        pass


async def on_stream_end(_, update) -> None:
    chat_id = int(update.chat_id)
    logger.info("[EVENT stream_end] chat=%s", chat_id)
    active_chats.pop(chat_id, None)
    stop_heartbeat(chat_id)
    await notify_node_stream_ended(chat_id, "stream_end")


async def on_chat_update(_, update) -> None:
    chat_id = int(update.chat_id)
    logger.info("[EVENT chat_update] chat=%s status=%s", chat_id, update.status)
    active_chats.pop(chat_id, None)
    stop_heartbeat(chat_id)
    await notify_node_stream_ended(chat_id, str(update.status))


async def on_participant(_, update) -> None:
    logger.info("[EVENT participant] chat=%s update=%s", update.chat_id, update)
    chat_id = int(update.chat_id)
    participant = getattr(update, "participant", None)
    action = str(getattr(update, "action", ""))
    uid = getattr(participant, "user_id", None)
    if (
        assistant_id is not None
        and uid == assistant_id
        and "KICKED" in action.upper()
        and chat_id in active_chats
    ):
        logger.error(
            "[CONFLICT] Assistant account id=%s (@%s) was kicked from chat=%s "
            "(likely joined from another Telegram app using the same account).",
            assistant_id,
            assistant_username,
            chat_id,
        )
        active_chats.pop(chat_id, None)
        stop_heartbeat(chat_id)
        await notify_node_stream_ended(chat_id, "same_account_conflict")


async def handle_health(_request: web.Request) -> web.Response:
    return web.json_response({"ok": True, "ready": ready, "active_chats": list(active_chats.keys())})


async def handle_debug(_request: web.Request) -> web.Response:
    return web.json_response({"ok": True, "ready": ready, "active_chats": active_chats})


async def handle_play(request: web.Request) -> web.Response:
    body = await request.json()
    chat_id = int(body["chat_id"])
    audio_path = body["audio_path"]
    title = body.get("title", "")

    if not Path(audio_path).exists():
        return web.json_response({"ok": False, "error": f"Audio file not found: {audio_path}"}, status=400)

    try:
        async for _ in app.get_dialogs(limit=100):
            pass
    except Exception as exc:
        logger.warning("Peer warm-up warning: %s", exc)

    try:
        logger.info("[PLAY] chat=%s title=%r path=%s", chat_id, title, audio_path)
        stream = MediaStream(
            audio_path,
            audio_parameters=AudioQuality.HIGH,
            audio_flags=MediaStream.Flags.REQUIRED,
            video_flags=MediaStream.Flags.IGNORE,
        )
        await call_py.play(chat_id, stream, config=GroupCallConfig(auto_start=True))
        logger.info("[PLAY] call_py.play() succeeded for chat=%s", chat_id)
        try:
            await call_py.unmute(chat_id)
            logger.info("[PLAY] unmute() succeeded for chat=%s", chat_id)
        except Exception as unmute_exc:
            logger.warning("[PLAY] unmute() warning for chat=%s: %s", chat_id, unmute_exc)
        active_chats[chat_id] = {"title": title, "audio_path": audio_path, "paused": False, "time": 0}
        stop_heartbeat(chat_id)
        heartbeat_tasks[chat_id] = asyncio.create_task(playback_heartbeat(chat_id))
        return web.json_response({"ok": True, "chat_id": chat_id, "title": title})
    except Exception as exc:
        logger.exception("play() failed for chat %s", chat_id)
        return web.json_response({"ok": False, "error": str(exc)}, status=500)


async def handle_pause(request: web.Request) -> web.Response:
    body = await request.json()
    chat_id = int(body["chat_id"])
    await call_py.pause(chat_id)
    if chat_id in active_chats:
        active_chats[chat_id]["paused"] = True
    return web.json_response({"ok": True})


async def handle_resume(request: web.Request) -> web.Response:
    body = await request.json()
    chat_id = int(body["chat_id"])
    await call_py.resume(chat_id)
    if chat_id in active_chats:
        active_chats[chat_id]["paused"] = False
    return web.json_response({"ok": True})


async def handle_leave(request: web.Request) -> web.Response:
    body = await request.json()
    chat_id = int(body["chat_id"])
    stop_heartbeat(chat_id)
    active_chats.pop(chat_id, None)
    try:
        await call_py.leave_call(chat_id)
    except Exception as exc:
        logger.warning("leave_call warning for %s: %s", chat_id, exc)
    return web.json_response({"ok": True})


async def main() -> None:
    global app, call_py, ready, assistant_id, assistant_username

    app = Client(
        "voice_assistant",
        api_id=API_ID,
        api_hash=API_HASH,
        session_string=SESSION_STRING,
        in_memory=True,
    )
    call_py = PyTgCalls(app)

    call_py.on_update(filters.stream_end())(on_stream_end)
    call_py.on_update(
        filters.chat_update(
            ChatUpdate.Status.LEFT_CALL
            | ChatUpdate.Status.KICKED
            | ChatUpdate.Status.CLOSED_VOICE_CHAT
            | ChatUpdate.Status.DISCARDED_CALL
        )
    )(on_chat_update)
    call_py.on_update(filters.call_participant())(on_participant)

    await app.start()
    try:
        me = await app.get_me()
        assistant_id = me.id
        assistant_username = me.username
        logger.info("Assistant logged in as %s (@%s, id=%s)", me.first_name, me.username, me.id)
    except Exception as exc:
        logger.warning("Could not fetch assistant profile: %s", exc)
    try:
        async for _ in app.get_dialogs(limit=100):
            pass
    except Exception as exc:
        logger.warning("Initial peer warm-up failed: %s", exc)
    await call_py.start()
    ready = True
    logger.info("Voice worker ready on http://127.0.0.1:%s", WORKER_PORT)

    web_app = web.Application()
    web_app.router.add_get("/health", handle_health)
    web_app.router.add_get("/debug", handle_debug)
    web_app.router.add_post("/play", handle_play)
    web_app.router.add_post("/pause", handle_pause)
    web_app.router.add_post("/resume", handle_resume)
    web_app.router.add_post("/leave", handle_leave)

    runner = web.AppRunner(web_app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", WORKER_PORT)
    await site.start()

    try:
        while True:
            await asyncio.sleep(3600)
    finally:
        for cid in list(heartbeat_tasks.keys()):
            stop_heartbeat(cid)
        await runner.cleanup()
        await app.stop()


if __name__ == "__main__":
    asyncio.run(main())
