
import os
import logging
from pathlib import Path
from io import BytesIO

import time as time_module

from flask import Blueprint, request, jsonify, session
from flask_login import current_user
from dotenv import load_dotenv
from google import genai
from google.genai import types
from PIL import Image, UnidentifiedImageError


# ==========================================
# CONFIGURATION
# ==========================================

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("SeniorCareAI")

ai_bp = Blueprint("ai", __name__)

PROJECT_FOLDER = Path(__file__).resolve().parent.parent
ENV_FILE = PROJECT_FOLDER / ".env"

load_dotenv(dotenv_path=ENV_FILE, override=True)

CHAT_MODEL = "gemini-3.5-flash-lite"
BACKUP_MODEL = "gemini-3.8-flash"

MAX_IMAGE_SIZE = 5 * 1024 * 1024

ALLOWED_FORMATS = {
    "JPEG": "image/jpeg",
    "PNG": "image/png",
    "WEBP": "image/webp"
}


# ==========================================
# API KEY
# ==========================================

def get_api_key():
    api_key = os.getenv("GEMINI_API_KEY", "").strip()

    placeholders = [
        "",
        "your_actual_gemini_api_key",
        "your_gemini_api_key",
        "paste_your_real_key_here",
        "your_new_key"
    ]

    if api_key.lower() in placeholders:
        raise ValueError("Gemini API key is missing. Check your .env file.")

    return api_key


# ==========================================
# FAST GEMINI REQUEST WITH BACKUP
# ==========================================

def ask_gemini(contents, models=None, max_tokens=150):

    if models is None:
        models = [CHAT_MODEL, BACKUP_MODEL]

    last_error = None

    for model_name in models:

        client = None

        try:
            logger.info("Trying Gemini model: %s", model_name)

            client = genai.Client(api_key=get_api_key())

            response = client.models.generate_content(
                model=model_name,
                contents=contents,
                config=types.GenerateContentConfig(
                    temperature=0.7,
                    max_output_tokens=max_tokens
                )
            )

            reply = (response.text or "").strip()

            if reply:
                logger.info("Gemini response received: %s", model_name)
                return reply

            raise RuntimeError("Gemini returned an empty response.")

        except Exception as error:

            last_error = error
            error_text = str(error).upper()

            temporary_error = any(
                code in error_text
                for code in [
                    "503",
                    "UNAVAILABLE",
                    "429",
                    "RESOURCE_EXHAUSTED",
                    "500",
                    "504",
                    "INTERNAL",
                    "DEADLINE_EXCEEDED"
                ]
            )

            logger.exception("Gemini model failed: %s", model_name)

            if not temporary_error:
                raise

            logger.warning("Trying backup model if available.")

        finally:
            if client is not None:
                client.close()

    raise RuntimeError(
        "AI services are temporarily busy. Please try again."
    ) from last_error


# ==========================================
# IMAGE VALIDATION
# ==========================================

def validate_image(image_bytes):

    if not image_bytes:
        raise ValueError("No photo was received.")

    if len(image_bytes) > MAX_IMAGE_SIZE:
        raise ValueError("Photo must be smaller than 5 MB.")

    try:
        image = Image.open(BytesIO(image_bytes))
        image.verify()

        image = Image.open(BytesIO(image_bytes))
        image_format = image.format

        if image_format not in ALLOWED_FORMATS:
            raise ValueError("Please use JPG, PNG or WEBP.")

        return types.Part.from_bytes(
            data=image_bytes,
            mime_type=ALLOWED_FORMATS[image_format]
        )

    except (UnidentifiedImageError, OSError):
        raise ValueError("The captured photo is invalid.")


# ==========================================
# FRIENDLY AI COMPANION
# ==========================================

def generate_companion_reply(
    message,
    history=None,
    photo_analysis=""
):

    if not isinstance(message, str) or not message.strip():
        raise ValueError("Please type a message.")

    if len(message) > 1000:
        raise ValueError("Message is too long.")

    history = history if isinstance(history, list) else []

    conversation = []

    # Keep only the last four conversation messages.
    for item in history[-4:]:

        if not isinstance(item, dict):
            continue

        role = item.get("role")
        content = item.get("content", "")

        if role not in ("user", "assistant"):
            continue

        if not isinstance(content, str):
            continue

        content = content.strip()[:400]

        if content:
            speaker = "Senior" if role == "user" else "SeniorCare AI"
            conversation.append(f"{speaker}: {content}")

    previous_messages = "\n".join(conversation)

    if not isinstance(photo_analysis, str):
        photo_analysis = ""

    prompt = f"""
You are SeniorCare AI, a caring and friendly companion
for senior citizens.

Previous conversation:
{previous_messages}

Photo observation:
{photo_analysis[:500]}

Senior's latest message:
{message.strip()}

Instructions:
- Reply directly and naturally.
- Use simple, friendly English.
- Be warm, patient and supportive.
- Ask one short follow-up question.
- Remember the recent conversation.
- If the senior feels stressed, suggest simple relaxation
  ideas such as slow breathing, a short walk or talking
  with someone they trust.
- Never diagnose a medical or mental health condition.
- Never guess feelings from facial expressions.
- Keep your answer short, around 2-4 sentences.

Reply as SeniorCare AI.
"""

    reply = ask_gemini(
        prompt,
        models=[CHAT_MODEL, BACKUP_MODEL],
        max_tokens=150
    )

    return reply or "I'm listening! ❤️ Tell me a little more."


# ==========================================
# TEXT CHAT
# ==========================================

@ai_bp.route("/api/chat", methods=["POST"])
def text_chat():

    try:
        data = request.get_json(silent=True) or {}

        reply = generate_companion_reply(
            message=data.get("message", ""),
            history=data.get("history", [])
        )

        return jsonify({
            "status": "success",
            "reply": reply
        })

    except ValueError as error:
        return jsonify({
            "status": "error",
            "message": str(error)
        }), 400

    except Exception:
        logger.exception("TEXT CHAT ERROR")

        return jsonify({
            "status": "error",
            "message": "AI chat is temporarily unavailable. Please try again."
        }), 500

# ==========================================
# CAREGIVER AI CHAT
# ==========================================

@ai_bp.route("/api/caregiver/chat", methods=["POST"])
def caregiver_chat():

    try:
        data = request.get_json(silent=True) or {}

        message = data.get("message", "")
        history = data.get("history", [])

        if not isinstance(message, str) or not message.strip():
            raise ValueError("Please type a message.")

        if len(message) > 1000:
            raise ValueError("Message is too long.")

        if not isinstance(history, list):
            history = []

        conversation = []

        for item in history[-4:]:
            if not isinstance(item, dict):
                continue

            role = item.get("role")
            content = item.get("content", "")

            if role not in ("user", "assistant"):
                continue

            if not isinstance(content, str):
                continue

            content = content.strip()[:400]

            if content:
                speaker = (
                    "Caregiver" if role == "user"
                    else "SeniorCare AI"
                )
                conversation.append(f"{speaker}: {content}")

        previous_messages = "\n".join(conversation)

        prompt = f"""
You are SeniorCare AI, a friendly and supportive
wellbeing assistant for caregivers of senior citizens.

Previous conversation:
{previous_messages}

Caregiver's latest message:
{message.strip()}

Instructions:
- Reply in simple, friendly English.
- Help caregivers support senior citizens.
- Give practical and compassionate suggestions.
- Encourage respectful communication and regular connection.
- Never diagnose medical or mental health conditions.
- Do not claim to monitor someone in real time.
- Ask one short follow-up question when appropriate.
- Keep replies around 2-4 sentences.

Reply as SeniorCare AI.
"""

        reply = ask_gemini(
            prompt,
            models=[CHAT_MODEL, BACKUP_MODEL],
            max_tokens=150
        )

        return jsonify({
            "status": "success",
            "reply": reply
        })

    except ValueError as error:
        return jsonify({
            "status": "error",
            "message": str(error)
        }), 400

    except Exception:
        logger.exception("CAREGIVER CHAT ERROR")

        return jsonify({
            "status": "error",
            "message": "AI companion is temporarily unavailable. Please try again."
        }), 500
    if not current_user.is_authenticated or current_user.role != "caregiver":
        return jsonify({
            "status": "error",
            "message": "Caregiver access only."
        }), 403

# ==========================================
# AUTOMATIC FACE ANALYSIS
# ==========================================

@ai_bp.route("/api/analyze-photo", methods=["POST"])
def analyze_photo():

    try:
        logger.info("FACE ANALYSIS STARTED")

        file = request.files.get("photo")

        if not file:
            raise ValueError("Please capture a photo first.")

        image_bytes = file.read(MAX_IMAGE_SIZE + 1)
        image_part = validate_image(image_bytes)

        prompt = """
You are SeniorCare AI.

Focus ONLY on the visible human face.

Observe:
- Whether a face is visible.
- Whether it is clear or unclear.
- Whether the person appears to be smiling.
- Whether the visible expression looks neutral
  or shows a visible frown.

Do not describe the background, clothes or objects.

Never assume actual feelings or diagnose a condition
from facial appearance.

Use simple, friendly English.
Write only 2-3 short sentences.
Finish by asking: How are you feeling today?
"""

        analysis = ask_gemini(
            [prompt, image_part],
            models=[CHAT_MODEL, BACKUP_MODEL],
            max_tokens=120
        )

        logger.info("FACE ANALYSIS COMPLETED")

        return jsonify({
            "status": "success",
            "analysis": analysis
        })

    except ValueError as error:
        return jsonify({
            "status": "error",
            "message": str(error)
        }), 400

    except Exception:
        logger.exception("PHOTO ANALYSIS ERROR")

        return jsonify({
            "status": "error",
            "message": "Photo analysis failed. Please try again."
        }), 500


# ==========================================
# CHAT AFTER PHOTO CAPTURE
# ==========================================


@ai_bp.route("/api/photo-chat", methods=["POST"])
def photo_chat():

    try:
        data = request.get_json(silent=True) or {}

        message = data.get("message", "")
        history = data.get("history", [])
        photo_analysis = data.get("photo_analysis", "")

        # Compatibility with older JavaScript.
        if not photo_analysis and data.get("image"):
            photo_analysis = (
                "The senior has captured a photo. "
                "The photo was analysed separately."
            )

        reply = generate_companion_reply(
            message=message,
            history=history,
            photo_analysis=photo_analysis
        )

        return jsonify({
            "status": "success",
            "reply": reply
        })

    except ValueError as error:
        return jsonify({
            "status": "error",
            "message": str(error)
        }), 400

    except Exception:
        logger.exception("PHOTO COMPANION CHAT ERROR")

        return jsonify({
            "status": "error",
            "message": "AI companion is temporarily unavailable."
        }), 500
