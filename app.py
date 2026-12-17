
import os
import secrets
import time as time_module
from flask import session
from datetime import datetime, time, timedelta
from functools import wraps
from zoneinfo import ZoneInfo

from flask import (
    Flask, render_template, jsonify, request,
    redirect, url_for, flash
)
from flask_sqlalchemy import SQLAlchemy
from flask_login import (
    LoginManager, UserMixin, login_user,
    logout_user, login_required, current_user
)
from werkzeug.security import generate_password_hash, check_password_hash
from sqlalchemy import UniqueConstraint
from voice_service import (
    create_voice_embedding,
    compare_voice_embeddings,
    encrypt_embedding,
    decrypt_embedding
)

# --------------------------------------------------
# APPLICATION CONFIGURATION
# --------------------------------------------------

app = Flask(__name__)

app.config["SECRET_KEY"] = os.environ.get(
    "SECRET_KEY", "change-this-development-secret"
)

app.config["SQLALCHEMY_DATABASE_URI"] = os.environ.get(
    "DATABASE_URL", "sqlite:///seniorcare_accounts.db"
)
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False

db = SQLAlchemy(app)

login_manager = LoginManager()
login_manager.init_app(app)
login_manager.login_view = "login_choice"

INDIA_TIMEZONE = ZoneInfo("Asia/Kolkata")
CHECKIN_DEADLINE = time(20, 0)

VALID_MOODS = [
    "Very Happy", "Happy", "Okay", "Sad", "Lonely"
]


# --------------------------------------------------
# USER MODEL
# --------------------------------------------------

class User(UserMixin, db.Model):
    id = db.Column(db.Integer, primary_key=True)

    name = db.Column(db.String(100), nullable=False)
    email = db.Column(db.String(150), unique=True, nullable=False)
    password_hash = db.Column(db.String(255), nullable=False)

    role = db.Column(db.String(20), nullable=False)

    link_code = db.Column(db.String(30), unique=True, nullable=True)

    senior_id = db.Column(
        db.Integer,
        db.ForeignKey("user.id"),
        nullable=True
    )

    created_at = db.Column(
        db.DateTime,
        default=lambda: datetime.now(INDIA_TIMEZONE)
    )

    def set_password(self, password):
        self.password_hash = generate_password_hash(password)

    def check_password(self, password):
        return check_password_hash(self.password_hash, password)


@login_manager.user_loader
def load_user(user_id):
    return db.session.get(User, int(user_id))


# --------------------------------------------------
# MOOD AND ALERT MODELS
# --------------------------------------------------

class MoodEntry(db.Model):
    id = db.Column(db.Integer, primary_key=True)

    senior_id = db.Column(
        db.Integer,
        db.ForeignKey("user.id"),
        nullable=False
    )

    mood = db.Column(db.String(30), nullable=False)
    note = db.Column(db.String(500), nullable=True)

    created_at = db.Column(
        db.DateTime,
        default=lambda: datetime.now(INDIA_TIMEZONE)
    )


class CaregiverAlert(db.Model):
    id = db.Column(db.Integer, primary_key=True)

    senior_id = db.Column(
        db.Integer,
        db.ForeignKey("user.id"),
        nullable=False
    )

    alert_date = db.Column(db.String(10), nullable=False)
    message = db.Column(db.String(250), nullable=False)

    status = db.Column(
        db.String(20),
        default="Pending",
        nullable=False
    )

    created_at = db.Column(
        db.DateTime,
        default=lambda: datetime.now(INDIA_TIMEZONE)
    )

    __table_args__ = (
        UniqueConstraint(
            "senior_id", "alert_date",
            name="unique_senior_daily_alert"
        ),
    )


# --------------------------------------------------
# VOICE PROFILE MODEL
# --------------------------------------------------

class VoiceProfile(db.Model):
    id = db.Column(db.Integer, primary_key=True)

    user_id = db.Column(
        db.Integer,
        db.ForeignKey("user.id"),
        unique=True,
        nullable=False
    )

    encrypted_embedding = db.Column(
        db.LargeBinary,
        nullable=False
    )

    created_at = db.Column(
        db.DateTime,
        default=lambda: datetime.now(INDIA_TIMEZONE),
        nullable=False
    )

    updated_at = db.Column(
        db.DateTime,
        default=lambda: datetime.now(INDIA_TIMEZONE),
        onupdate=lambda: datetime.now(INDIA_TIMEZONE),
        nullable=False
    )


# --------------------------------------------------
# AUTHENTICATION HELPERS
# --------------------------------------------------

def role_required(role):
    def decorator(function):
        @wraps(function)
        @login_required
        def wrapper(*args, **kwargs):
            if current_user.role != role:
                if current_user.role == "senior":
                    return redirect(url_for("home"))

                return redirect(url_for("caregiver_dashboard"))

            return function(*args, **kwargs)

        return wrapper

    return decorator


def current_india_time():
    return datetime.now(INDIA_TIMEZONE)


def generate_link_code():
    while True:
        code = secrets.token_hex(4).upper()

        if not User.query.filter_by(link_code=code).first():
            return code


# --------------------------------------------------
# LOGIN CHOICE
# --------------------------------------------------

@app.route("/")
@app.route("/login")
def login_choice():

    if current_user.is_authenticated:
        if current_user.role == "senior":
            return redirect(url_for("home"))

        return redirect(url_for("caregiver_dashboard"))

    return render_template("login.html")


# --------------------------------------------------
# SENIOR REGISTRATION
# --------------------------------------------------

@app.route("/senior/register", methods=["GET", "POST"])
def senior_register():

    if current_user.is_authenticated:
        return redirect(url_for("home"))

    if request.method == "POST":

        name = request.form.get("name", "").strip()
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")

        if not name or not email or not password:
            flash("Please complete all fields.")
            return render_template("senior_register.html")

        if len(password) < 8:
            flash("Password must contain at least 8 characters.")
            return render_template("senior_register.html")

        if User.query.filter_by(email=email).first():
            flash("This email is already registered.")
            return render_template("senior_register.html")

        link_code = generate_link_code()

        senior = User(
            name=name,
            email=email,
            role="senior",
            link_code=link_code
        )

        senior.set_password(password)

        db.session.add(senior)
        db.session.commit()

        flash(
            "Registration successful! Your caregiver linking code is: "
            + link_code
        )

        return render_template(
            "senior_register.html",
            link_code=link_code,
            registration_success=True
        )

    return render_template("senior_register.html")


# --------------------------------------------------
# CAREGIVER REGISTRATION
# --------------------------------------------------

@app.route("/caregiver/register", methods=["GET", "POST"])
def caregiver_register():

    if current_user.is_authenticated:
        return redirect(url_for("caregiver_dashboard"))

    if request.method == "POST":

        name = request.form.get("name", "").strip()
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")
        link_code = request.form.get("link_code", "").strip().upper()

        if not name or not email or not password or not link_code:
            flash("Please complete all fields.")
            return render_template("caregiver_register.html")

        if len(password) < 8:
            flash("Password must contain at least 8 characters.")
            return render_template("caregiver_register.html")

        if User.query.filter_by(email=email).first():
            flash("This email is already registered.")
            return render_template("caregiver_register.html")

        senior = User.query.filter_by(
            link_code=link_code,
            role="senior"
        ).first()

        if not senior:
            flash("Invalid senior linking code.")
            return render_template("caregiver_register.html")

        caregiver = User(
            name=name,
            email=email,
            role="caregiver",
            senior_id=senior.id
        )

        caregiver.set_password(password)

        db.session.add(caregiver)
        db.session.commit()

        flash("Caregiver account created successfully.")

        return redirect(url_for("caregiver_login"))

    return render_template("caregiver_register.html")


# --------------------------------------------------
# SENIOR LOGIN
# --------------------------------------------------

@app.route("/senior/login", methods=["GET", "POST"])
def senior_login():

    if current_user.is_authenticated:
        if current_user.role == "senior":
            return redirect(url_for("home"))

        return redirect(url_for("caregiver_dashboard"))

    if request.method == "POST":

        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")

        user = User.query.filter_by(
            email=email,
            role="senior"
        ).first()

        if user and user.check_password(password):
            login_user(user)
            return redirect(url_for("home"))

        flash("Incorrect email or password.")

    return render_template("senior_login.html")


# --------------------------------------------------
# CAREGIVER LOGIN
# --------------------------------------------------

@app.route("/caregiver/login", methods=["GET", "POST"])
def caregiver_login():

    if current_user.is_authenticated:
        if current_user.role == "caregiver":
            return redirect(url_for("caregiver_dashboard"))

        return redirect(url_for("home"))

    if request.method == "POST":

        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")

        user = User.query.filter_by(
            email=email,
            role="caregiver"
        ).first()

        if user and user.check_password(password):
            login_user(user)
            return redirect(url_for("caregiver_dashboard"))

        flash("Incorrect email or password.")

    return render_template("caregiver_login.html")


# --------------------------------------------------
# LOGOUT
# --------------------------------------------------

@app.route("/logout")
@login_required
def logout():

    logout_user()
    return redirect(url_for("login_choice"))


# --------------------------------------------------
# FORGOT PASSWORD PLACEHOLDER
# --------------------------------------------------

@app.route("/forgot-password")
def forgot_password():

    return (
        "Password reset by email is not configured yet. "
        "We will add secure email verification next.",
        501
    )


# --------------------------------------------------
# SENIOR DASHBOARD
# --------------------------------------------------

@app.route("/dashboard")
@login_required
def dashboard_redirect():

    if current_user.role == "senior":
        return redirect(url_for("home"))

    return redirect(url_for("caregiver_dashboard"))


@app.route("/senior")
@role_required("senior")
def home():

    return render_template("index.html")


# --------------------------------------------------
# CAREGIVER DASHBOARD
# --------------------------------------------------

@app.route("/caregiver/dashboard")
@role_required("caregiver")
def caregiver_dashboard():

    senior = db.session.get(User, current_user.senior_id)

    if not senior:
        return "No linked senior account was found.", 404

    today = current_india_time().date()
    week_start = today - timedelta(days=6)

    # SQLite returns these timestamps as naive local datetimes.
    week_start_datetime = datetime.combine(week_start, time.min)
    tomorrow_datetime = datetime.combine(today + timedelta(days=1), time.min)

    weekly_entries = MoodEntry.query.filter(
        MoodEntry.senior_id == senior.id,
        MoodEntry.created_at >= week_start_datetime,
        MoodEntry.created_at < tomorrow_datetime
    ).order_by(
        MoodEntry.created_at.desc()
    ).all()

    entries_by_date = {}
    for entry in weekly_entries:
        entries_by_date.setdefault(entry.created_at.date(), []).append(entry)

    weekly_mood_counts = {
        mood: sum(1 for entry in weekly_entries if entry.mood == mood)
        for mood in VALID_MOODS
    }
    mood_icons = {
        "Very Happy": "😄",
        "Happy": "😊",
        "Okay": "🙂",
        "Sad": "😔",
        "Lonely": "💙"
    }
    weekly_days = []
    for day_offset in range(7):
        day_date = week_start + timedelta(days=day_offset)
        day_entries = entries_by_date.get(day_date, [])
        latest_entry = day_entries[0] if day_entries else None
        mood = latest_entry.mood if latest_entry else None
        weekly_days.append({
            "weekday": day_date.strftime("%a"),
            "date": day_date.strftime("%d %b"),
            "mood": mood,
            "mood_icon": mood_icons.get(mood, "-"),
            "count": len(day_entries)
        })

    return render_template(
        "caregiver_dashboard.html",
        caregiver_name=current_user.name,
        senior_name=senior.name,
        weekly_days=weekly_days,
        weekly_mood_counts=weekly_mood_counts,
        weekly_checkin_count=len(weekly_entries),
        weekly_days_logged=len(entries_by_date),
        weekly_range=f"{week_start.strftime('%d %b')} - {today.strftime('%d %b %Y')}"
    )


# --------------------------------------------------
# SAVE DAILY MOOD CHECK-IN
# --------------------------------------------------

@app.route("/api/checkin", methods=["POST"])
@role_required("senior")
def save_checkin():

    data = request.get_json(silent=True) or {}

    mood = data.get("mood", "")
    note = data.get("note", "")

    if not isinstance(mood, str) or mood not in VALID_MOODS:
        return jsonify({
            "status": "error",
            "message": "Please select a valid mood."
        }), 400

    if not isinstance(note, str) or len(note) > 500:
        return jsonify({
            "status": "error",
            "message": "Your note must be 500 characters or less."
        }), 400

    if data.get("source") == "voice_companion":
        today = current_india_time().date()
        start_of_day = datetime.combine(today, time.min)
        start_of_tomorrow = datetime.combine(today + timedelta(days=1), time.min)
        existing_entry = MoodEntry.query.filter(
            MoodEntry.senior_id == current_user.id,
            MoodEntry.created_at >= start_of_day,
            MoodEntry.created_at < start_of_tomorrow
        ).order_by(MoodEntry.created_at.desc()).first()

        if existing_entry:
            existing_entry.mood = mood
            db.session.commit()
            return jsonify({
                "status": "success",
                "message": "Today's mood check-in has been updated.",
                "id": existing_entry.id
            })

    entry = MoodEntry(
        senior_id=current_user.id,
        mood=mood,
        note=note.strip()
    )

    db.session.add(entry)
    db.session.commit()

    return jsonify({
        "status": "success",
        "message": "Your check-in has been saved successfully!",
        "id": entry.id
    })


# --------------------------------------------------
# LOAD SENIOR MOOD HISTORY
# --------------------------------------------------

@app.route("/api/checkins")
@role_required("senior")
def get_checkins():

    entries = MoodEntry.query.filter_by(
        senior_id=current_user.id
    ).order_by(
        MoodEntry.created_at.desc()
    ).limit(20).all()

    results = []

    for entry in entries:
        results.append({
            "id": entry.id,
            "mood": entry.mood,
            "note": entry.note,
            "date": entry.created_at.strftime("%d %b %Y, %I:%M %p")
        })

    return jsonify({
        "status": "success",
        "checkins": results
    })


# --------------------------------------------------
# WELLBEING INSIGHTS
# --------------------------------------------------

@app.route("/api/wellbeing-insights")
@role_required("senior")
def wellbeing_insights():

    today = current_india_time().date()

    entries = MoodEntry.query.filter_by(
        senior_id=current_user.id
    ).order_by(
        MoodEntry.created_at.desc()
    ).all()

    recent_entries = [
        entry for entry in entries
        if 0 <= (today - entry.created_at.date()).days < 7
    ]

    total_checkins = len(recent_entries)

    if total_checkins == 0:
        return jsonify({
            "status": "success",
            "period": "Last 7 days",
            "total_checkins": 0,
            "mood_counts": {},
            "insight": (
                "There are not enough check-ins yet. "
                "Try completing a daily wellbeing check-in."
            ),
            "suggestion": (
                "Take a moment to share how you are feeling today."
            )
        })

    mood_counts = {mood: 0 for mood in VALID_MOODS}

    for entry in recent_entries:
        mood_counts[entry.mood] += 1

    positive_count = mood_counts["Very Happy"] + mood_counts["Happy"]
    low_mood_count = mood_counts["Sad"] + mood_counts["Lonely"]

    if low_mood_count >= 3:

        insight = (
            "Several recent self-reported check-ins show sadness or "
            "loneliness. Consider talking with someone trusted."
        )

        suggestion = (
            "Consider calling a family member, talking to a friend, "
            "or joining a social activity."
        )

    elif positive_count > low_mood_count:

        insight = (
            "Your recent check-ins show more positive moods. "
            "Keep enjoying activities and connections that help you feel good."
        )

        suggestion = (
            "Continue your daily activities and stay connected "
            "with people you care about."
        )

    elif low_mood_count > 0:

        insight = (
            "Some recent check-ins show difficult feelings. "
            "Connecting with someone you trust may help."
        )

        suggestion = "Consider sharing how you feel with a trusted person."

    else:

        insight = (
            "Your recent check-ins show a mixture of feelings. "
            "Keep tracking your wellbeing each day."
        )

        suggestion = (
            "Try a relaxing activity and maintain regular contact "
            "with family and friends."
        )

    return jsonify({
        "status": "success",
        "period": "Last 7 days",
        "total_checkins": total_checkins,
        "mood_counts": mood_counts,
        "positive_checkins": positive_count,
        "sad_or_lonely_checkins": low_mood_count,
        "insight": insight,
        "suggestion": suggestion
    })


# --------------------------------------------------
# MISSED CHECK-IN DETECTION
# --------------------------------------------------

def check_for_missed_checkin(senior_id):

    now = current_india_time()
    today = now.date()

    if now.time() < CHECKIN_DEADLINE:
        return

    start_of_day = datetime.combine(
        today, time.min, tzinfo=INDIA_TIMEZONE
    )

    deadline_datetime = datetime.combine(
        today, CHECKIN_DEADLINE, tzinfo=INDIA_TIMEZONE
    )

    existing_checkin = MoodEntry.query.filter(
        MoodEntry.senior_id == senior_id,
        MoodEntry.created_at >= start_of_day,
        MoodEntry.created_at <= deadline_datetime
    ).first()

    if existing_checkin:
        return

    existing_alert = CaregiverAlert.query.filter_by(
        senior_id=senior_id,
        alert_date=today.isoformat()
    ).first()

    if existing_alert:
        return

    alert = CaregiverAlert(
        senior_id=senior_id,
        alert_date=today.isoformat(),
        message="No daily wellbeing check-in was received before 8:00 PM.",
        status="Pending"
    )

    db.session.add(alert)

    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        app.logger.exception("Could not create caregiver alert.")


# --------------------------------------------------
# CAREGIVER DAILY CHECK-IN STATUS
# --------------------------------------------------

@app.route("/api/caregiver/checkin-status")
@role_required("caregiver")
def caregiver_checkin_status():

    senior_id = current_user.senior_id

    if not senior_id:
        return jsonify({
            "status": "error",
            "message": "No linked senior account."
        }), 404

    now = current_india_time()
    today = now.date()
    week_start = today - timedelta(days=6)
    week_start_datetime = datetime.combine(week_start, time.min)
    tomorrow_datetime = datetime.combine(today + timedelta(days=1), time.min)

    weekly_entries = MoodEntry.query.filter(
        MoodEntry.senior_id == senior_id,
        MoodEntry.created_at >= week_start_datetime,
        MoodEntry.created_at < tomorrow_datetime
    ).order_by(MoodEntry.created_at.desc()).all()

    entries_by_date = {}
    for weekly_entry in weekly_entries:
        entries_by_date.setdefault(weekly_entry.created_at.date(), []).append(weekly_entry)

    weekly_mood_counts = {
        mood: sum(1 for weekly_entry in weekly_entries if weekly_entry.mood == mood)
        for mood in VALID_MOODS
    }
    mood_icons = {
        "Very Happy": "\U0001F604",
        "Happy": "\U0001F60A",
        "Okay": "\U0001F642",
        "Sad": "\U0001F614",
        "Lonely": "\U0001F499"
    }
    weekly_days = []
    for day_offset in range(7):
        day_date = week_start + timedelta(days=day_offset)
        day_entries = entries_by_date.get(day_date, [])
        latest_entry = day_entries[0] if day_entries else None
        mood = latest_entry.mood if latest_entry else None
        weekly_days.append({
            "weekday": day_date.strftime("%a"),
            "date": day_date.strftime("%d %b"),
            "mood": mood,
            "mood_icon": mood_icons.get(mood, "-"),
            "count": len(day_entries)
        })

    weekly_summary = {
        "weekly_days": weekly_days,
        "weekly_mood_counts": weekly_mood_counts,
        "weekly_days_logged": len(entries_by_date),
        "weekly_checkin_count": len(weekly_entries),
        "weekly_range": f"{week_start.strftime('%d %b')} - {today.strftime('%d %b %Y')}"
    }

    # SQLite stores these timestamps as naive local datetimes.
    start_of_day = datetime.combine(today, time.min)

    start_of_tomorrow = datetime.combine(
        today + timedelta(days=1),
        time.min
    )

    entry = MoodEntry.query.filter(
        MoodEntry.senior_id == senior_id,
        MoodEntry.created_at >= start_of_day,
        MoodEntry.created_at < start_of_tomorrow
    ).order_by(
        MoodEntry.created_at.desc()
    ).first()

    if not entry:
        return jsonify({
            "status": "success",
            "checkin_completed": False,
            "checkin_status": "Pending",
            "mood": None,
            "checkin_time": None,
            "date": today.isoformat(),
            **weekly_summary
        })

    return jsonify({
        "status": "success",
        "checkin_completed": True,
        "checkin_status": "Completed",
        "mood": entry.mood,
        "checkin_time": entry.created_at.strftime("%I:%M %p"),
        "date": today.isoformat(),
        **weekly_summary
    })


# --------------------------------------------------
# CAREGIVER ALERTS
# --------------------------------------------------

@app.route("/api/caregiver/alerts")
@role_required("caregiver")
def get_caregiver_alerts():

    senior_id = current_user.senior_id

    if not senior_id:
        return jsonify({
            "status": "error",
            "message": "No linked senior account."
        }), 404

    check_for_missed_checkin(senior_id)

    alerts = CaregiverAlert.query.filter_by(
        senior_id=senior_id
    ).order_by(
        CaregiverAlert.created_at.desc()
    ).all()

    results = []

    for alert in alerts:
        results.append({
            "id": alert.id,
            "date": alert.alert_date,
            "message": alert.message,
            "status": alert.status,
            "created_at": (
                alert.created_at.strftime("%d %b %Y, %I:%M %p")
                if alert.created_at else ""
            )
        })

    pending_count = sum(
        1 for alert in alerts if alert.status == "Pending"
    )

    return jsonify({
        "status": "success",
        "deadline": "8:00 PM IST",
        "alerts": results,
        "total_alerts": len(results),
        "pending_alerts": pending_count
    })


# --------------------------------------------------
# UPDATE CAREGIVER ALERT
# --------------------------------------------------

@app.route("/api/caregiver/alerts/<int:alert_id>", methods=["POST"])
@role_required("caregiver")
def update_caregiver_alert(alert_id):

    data = request.get_json(silent=True) or {}
    new_status = data.get("status")

    if new_status not in ["Pending", "Contacted"]:
        return jsonify({
            "status": "error",
            "message": "Status must be Pending or Contacted."
        }), 400

    alert = CaregiverAlert.query.filter_by(
        id=alert_id,
        senior_id=current_user.senior_id
    ).first()

    if not alert:
        return jsonify({
            "status": "error",
            "message": "Alert not found."
        }), 404

    alert.status = new_status
    db.session.commit()

    return jsonify({
        "status": "success",
        "message": "Alert status updated successfully.",
        "alert_id": alert.id,
        "new_status": alert.status
    })


# --------------------------------------------------
# AI PHOTO ANALYSIS AND COMPANION ROUTES
# --------------------------------------------------

from routes.ai_routes import ai_bp


@ai_bp.before_request
def protect_ai_routes():

    if not current_user.is_authenticated:
        return jsonify({
            "status": "error",
            "message": "Please log in to use this feature."
        }), 401

    if current_user.role == "caregiver":

        if request.endpoint == "ai.caregiver_chat":
            return None

        return jsonify({
            "status": "error",
            "message": (
                "This AI feature is available only in the senior dashboard."
            )
        }), 403

    if current_user.role != "senior":
        return jsonify({
            "status": "error",
            "message": "Access denied."
        }), 403


app.register_blueprint(ai_bp)


# --------------------------------------------------
# CREATE DATABASE TABLES
# --------------------------------------------------

with app.app_context():
    db.create_all()



# --------------------------------------------------
# VOICE VERIFICATION API
# --------------------------------------------------

@app.route("/api/voice/verify", methods=["POST"])
@login_required
def verify_voice():

    session.pop("voice_verified_user_id", None)
    session.pop("voice_verified_at", None)

    if current_user.role not in ["senior", "caregiver"]:
        return jsonify({
            "status": "error",
            "message": "Access denied."
        }), 403

    audio_file = request.files.get("audio")

    if not audio_file:
        return jsonify({
            "status": "error",
            "message": "Please provide a voice recording."
        }), 400

    try:
        profile = VoiceProfile.query.filter_by(
            user_id=current_user.id
        ).first()

        if not profile:
            return jsonify({
                "status": "error",
                "message": "No voice profile found. Please register your voice first."
            }), 404

        audio_bytes = audio_file.read()

        new_embedding = create_voice_embedding(audio_bytes)

        # Temporary repeatability diagnostic
        test_embedding = create_voice_embedding(audio_bytes)

        repeat_similarity = compare_voice_embeddings(
            new_embedding,
            test_embedding
        )

        app.logger.info(
            "VOICE REPEAT TEST: similarity=%.4f",
            repeat_similarity
        )

        stored_embedding = decrypt_embedding(
            profile.encrypted_embedding
        )

        similarity = compare_voice_embeddings(
            stored_embedding,
            new_embedding
        )

        # Temporary testing threshold only.
        threshold = 0.75

        app.logger.info(
            "VOICE CHECK: user_id=%s similarity=%.4f threshold=%.2f",
            current_user.id,
            similarity,
            threshold
        )

        if similarity >= threshold:

            session["voice_verified_user_id"] = current_user.id
            session["voice_verified_at"] = time_module.time()

            return jsonify({
                "status": "success",
                "verified": True,
                "message": "Voice matched successfully."
            }), 200

        return jsonify({
            "status": "success",
            "verified": False,
            "message": "Voice did not match."
        }), 200

    except ValueError as exc:
        return jsonify({
            "status": "error",
            "message": str(exc)
        }), 400

    except Exception:
        app.logger.exception("Voice verification failed.")
        return jsonify({
            "status": "error",
            "message": "Voice verification failed. Please try again."
        }), 500


# --------------------------------------------------
# RUN APPLICATION
# --------------------------------------------------

if __name__ == "__main__":
    app.run(debug=True, use_reloader=False)
