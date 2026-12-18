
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

        observation_languages = {
            "en": "English",
            "hi": "Hindi",
            "kn": "Kannada"
        }

        observation_language = observation_languages.get(
            requested_language, "English"
        )

        prompt = f"""
You are SeniorCare AI, an empathetic elderly wellbeing companion.

Analyse only the visible facial expression in the supplied photo.

Choose exactly one label:
ANGRY, SAD, HAPPY, NEUTRAL, UNKNOWN.

If the face is unclear or expression is ambiguous, choose UNKNOWN.

Do not claim to know the person's actual feelings.
Do not diagnose any medical or mental health condition.
Do not describe background, clothes, or objects.

Return only valid JSON with exactly these string keys:
emotion, observation, conversation_starter.

Rules:
- emotion: One of the five allowed labels.
- observation: Brief, neutral description of visible facial cues.
- conversation_starter: One gentle, friendly, open-ended question.
- Never assume the person's emotional state.
- If UNKNOWN, ask a general friendly question.
- Write observation and conversation_starter in {observation_language}.
- Keep the emotion label in English.
- Do not include Markdown or additional text.
"""

        analysis_response = ask_gemini(
            [prompt, image_part],
            models=[CHAT_MODEL, BACKUP_MODEL],
            max_tokens=250
        )

        try:
            parsed_analysis = json.loads(analysis_response)
        except (TypeError, json.JSONDecodeError):
            parsed_analysis = {}

        if not isinstance(parsed_analysis, dict):
            parsed_analysis = {}

        valid_emotions = {
            "ANGRY", "SAD", "HAPPY", "NEUTRAL", "UNKNOWN"
        }

        emotion = parsed_analysis.get("emotion", "UNKNOWN")

        if (
            not isinstance(emotion, str)
            or emotion.upper() not in valid_emotions
        ):
            emotion = "UNKNOWN"
        else:
            emotion = emotion.upper()

        observation = parsed_analysis.get("observation", "")

        if not isinstance(observation, str):
            observation = ""

        conversation_starter = parsed_analysis.get(
            "conversation_starter", ""
        )

        if not isinstance(conversation_starter, str):
            conversation_starter = ""

        analysis = (
            observation.strip()[:300]
            or "No clear facial expression could be estimated."
        )

        conversation_starter = (
            conversation_starter.strip()[:300]
            or "How are you feeling today? Would you like to talk?"
        )

        logger.info(
            "FACE ANALYSIS COMPLETED: %s",
            emotion
        )

        return jsonify({
            "status": "success",
            "analysis": analysis,
            "emotion": emotion,
            "conversation_starter": conversation_starter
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
