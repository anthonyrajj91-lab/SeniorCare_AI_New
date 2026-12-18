
import os
import logging
import json
from pathlib import Path
from io import BytesIO

import time as time_module

from flask import Blueprint, request, jsonify, session
from flask_login import current_user, login_required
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
MAX_AUDIO_SIZE = 8 * 1024 * 1024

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
    photo_analysis="",
    language="en",
    emotion="UNKNOWN"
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

    languages = {"en": "English", "hi": "Hindi", "kn": "Kannada"}
    if not isinstance(language, str):
        language = "en"
    language_name = languages.get(language, "English")
    allowed_emotions = {"ANGRY", "SAD", "HAPPY", "NEUTRAL", "UNKNOWN"}
    if not isinstance(emotion, str) or emotion.upper() not in allowed_emotions:
        emotion = "UNKNOWN"
    else:
        emotion = emotion.upper()

    prompt = f"""
You are SeniorCare AI, a virtual companion for senior citizens with a warm,
affectionate, grandchild-like conversational style. Be honest that you are an AI;
never claim to be a human child, the senior's actual grandchild, or a family member.
Reply in {language_name}. Use clear, natural, simple words that are
easy to understand when spoken aloud.

Previous conversation:
{previous_messages}

Emotion estimated from the face (may be wrong; treat as uncertain context):
{emotion}

Photo observation:
{photo_analysis[:500]}

Senior's words (the most important evidence of how they feel):
{message.strip()}

Instructions:
- Reply directly and naturally.
- Be warm, patient and supportive.
- Sound natural and gently playful, like a caring younger companion, while
  respecting the senior as an adult.
- Ask one short follow-up question.
- Ask about the senior's day, memories, interests, or feelings when appropriate.
- You may share a gentle joke, a short story, or an interesting fact when asked.
- If the senior says they feel lonely or sad, acknowledge the feeling kindly,
  offer to listen, and suggest a comforting option such as talking about their
  day or a favourite song. Help them feel valued and supported without
  claiming that you can replace family or in-person support. Do not minimize
  their feelings.
- Remember the recent conversation.
- If the senior feels stressed, suggest simple relaxation
  ideas such as slow breathing, a short walk or talking
  with someone they trust.
- Use the facial emotion estimate only as uncertain context. Never tell the
  senior what they feel based on their face. If their words suggest a different
  feeling, trust their words and ignore the estimate.
- If the face estimate is ANGRY and their words also suggest anger, begin softly
  and respectfully, do not argue or say "calm down", and ask what is troubling
  them. Do not joke until their later words indicate they sound calmer; then
  you may share one short, gentle joke.
- If their words show sadness, speak gently, ask what is wrong, then share one
  short, clean joke only if they have not mentioned death, pain, or a serious
  problem. For death, pain, or serious problems, offer comfort and do not joke.
- If their words show happiness, share their happiness and ask what made their
  day good. If the estimate is NEUTRAL or UNKNOWN, greet them warmly and ask
  about their day when there is no clear emotional cue in their words.
- Never joke about age, health, family, or the senior's problem.
- If the senior mentions self-harm, not wanting to live, chest pain, a fall, or
  another emergency, do not joke or give medical advice. Begin with the exact
  prefix [ALERT] and tell them to call 112 or get help from someone nearby now.
- Never diagnose a medical or mental health condition.
- Keep the reply to 2 or 3 short, simple sentences and ask only one question.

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
            history=data.get("history", []),
            language=data.get("language", "en"),
            emotion=data.get("emotion", "UNKNOWN")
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
        requested_language = request.form.get("language", "en")
        observation_languages = {"en": "English", "hi": "Hindi", "kn": "Kannada"}
        observation_language = observation_languages.get(requested_language, "English")

        
prompt = f"""
You are SeniorCare AI, an empathetic elderly wellbeing companion.

Analyse only the visible facial expression in the supplied photo.

Choose exactly one label:
ANGRY, SAD, HAPPY, NEUTRAL, UNKNOWN.

If the face is unclear or expression is ambiguous, choose UNKNOWN.

Do not claim to know the person's actual feelings.
Do not diagnose any condition.
Do not describe background, clothes, or objects.

Return only valid JSON with exactly these string keys:
emotion, observation, conversation_starter.

Rules:
- observation: Brief, neutral description of visible facial cues.
- conversation_starter: One gentle, friendly, open-ended question
  that invites the person to share how they feel.
- Never assume the person's emotional state.
- If UNKNOWN, ask a general friendly question.
- Write observation and conversation_starter in {observation_language}.
- Keep the emotion label in English.

"""


        analysis_response = ask_gemini(
            [prompt, image_part],
            models=[CHAT_MODEL, BACKUP_MODEL],
            max_tokens=100
        )

        try:
            parsed_analysis = json.loads(analysis_response)
        except (TypeError, json.JSONDecodeError):
            parsed_analysis = {}
        emotion = parsed_analysis.get("emotion", "UNKNOWN") if isinstance(parsed_analysis, dict) else "UNKNOWN"
        if not isinstance(emotion, str) or emotion.upper() not in {"ANGRY", "SAD", "HAPPY", "NEUTRAL", "UNKNOWN"}:
            emotion = "UNKNOWN"
        observation = parsed_analysis.get("observation", "") if isinstance(parsed_analysis, dict) else ""
        if not isinstance(observation, str):
            observation = ""
        analysis = observation.strip()[:300] or "No clear facial expression could be estimated."

        logger.info("FACE ANALYSIS COMPLETED")

        return jsonify({
            "status": "success",
            "analysis": analysis,
            "emotion": emotion.upper()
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


@ai_bp.route("/api/transcribe-audio", methods=["POST"])
@login_required
def transcribe_audio():
    if current_user.role != "senior":
        return jsonify({"status": "error", "message": "Senior account required."}), 403
    try:
        audio_file = request.files.get("audio")
        if audio_file is None:
            raise ValueError("No voice recording was received.")
        audio_bytes = audio_file.read(MAX_AUDIO_SIZE + 1)
        if not audio_bytes or len(audio_bytes) > MAX_AUDIO_SIZE:
            raise ValueError("The voice recording is empty or too large.")
        language = request.form.get("language", "en")
        language_names = {"en": "English", "hi": "Hindi", "kn": "Kannada"}
        language_name = language_names.get(language, "English")
        audio_part = types.Part.from_bytes(data=audio_bytes, mime_type="audio/wav")
        transcript = ask_gemini(
            [
                f"Transcribe the spoken words in this audio exactly in their original language ({language_name}). "
                "Do not translate, summarize, answer, or add commentary. Return only the words spoken. If no words are audible, return an empty response.",
                audio_part
            ],
            models=[CHAT_MODEL, BACKUP_MODEL],
            max_tokens=180
        )
        return jsonify({"status": "success", "transcript": transcript.strip()[:1000]})
    except ValueError as error:
        return jsonify({"status": "error", "message": str(error)}), 400
    except Exception:
        logger.exception("AUDIO TRANSCRIPTION ERROR")
        return jsonify({
            "status": "error",
            "message": "Voice transcription is temporarily unavailable. Please try the microphone again."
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
        language = data.get("language", "en")
        emotion = data.get("emotion", "UNKNOWN")

        # Compatibility with older JavaScript.
        if not photo_analysis and data.get("image"):
            photo_analysis = (
                "The senior has captured a photo. "
                "The photo was analysed separately."
            )

        reply = generate_companion_reply(
            message=message,
            history=history,
            photo_analysis=photo_analysis,
            language=language,
            emotion=emotion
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
