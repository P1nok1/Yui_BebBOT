import os
from pathlib import Path
from dotenv import load_dotenv, set_key
from pyrogram import Client

ROOT_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = ROOT_DIR / ".env"
load_dotenv(ENV_PATH)


def main() -> None:
    api_id = os.getenv("TELEGRAM_API_ID") or input("Enter TELEGRAM_API_ID (from https://my.telegram.org): ").strip()
    api_hash = os.getenv("TELEGRAM_API_HASH") or input("Enter TELEGRAM_API_HASH: ").strip()

    if not api_id or not api_hash:
        raise SystemExit("TELEGRAM_API_ID and TELEGRAM_API_HASH are required.")

    with Client("session_gen", api_id=int(api_id), api_hash=api_hash, in_memory=True) as app:
        session_string = app.export_session_string()

    set_key(str(ENV_PATH), "TELEGRAM_API_ID", str(api_id))
    set_key(str(ENV_PATH), "TELEGRAM_API_HASH", api_hash)
    set_key(str(ENV_PATH), "TELEGRAM_SESSION_STRING", session_string)
    print(f"Saved MTProto credentials and session string to {ENV_PATH}")


if __name__ == "__main__":
    main()
