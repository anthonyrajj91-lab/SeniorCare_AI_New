
import io
import os
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
import torchaudio.functional as audio_functional

from dotenv import load_dotenv
from cryptography.fernet import Fernet
from speechbrain.inference.speaker import EncoderClassifier


# --------------------------------------------------
# CONFIGURATION
# --------------------------------------------------

BASE_DIR = Path(__file__).resolve().parent

load_dotenv(BASE_DIR / ".env", override=False)

MODEL_DIR = Path(os.environ.get(
    "VOICE_MODEL_DIR", str(BASE_DIR / "pretrained_models" / "spkrec-ecapa-voxceleb")
))

SAMPLE_RATE = 16000
MIN_AUDIO_SECONDS = 2
MAX_AUDIO_SECONDS = 15

_voice_model = None


# --------------------------------------------------
# LOAD SPEAKER RECOGNITION MODEL
# --------------------------------------------------

def get_voice_model():
    global _voice_model

    if _voice_model is None:
        _voice_model = EncoderClassifier.from_hparams(
            source="speechbrain/spkrec-ecapa-voxceleb",
            savedir=str(MODEL_DIR),
            run_opts={"device": "cpu"}
        )

    return _voice_model


# --------------------------------------------------
# CREATE VOICE EMBEDDING
# --------------------------------------------------

def create_voice_embedding(audio_bytes):

    if not audio_bytes:
        raise ValueError("No audio was received.")

    try:
        audio, sample_rate = sf.read(
            io.BytesIO(audio_bytes),
            dtype="float32",
            always_2d=True
        )

    except Exception as exc:
        raise ValueError(
            "Invalid audio. Please provide a WAV recording."
        ) from exc

    if audio.size == 0:
        raise ValueError("The audio recording is empty.")

    # Convert stereo to mono
    audio = np.mean(audio, axis=1)

    # Calculate duration
    duration = len(audio) / sample_rate

    # Audio diagnostics
    audio_peak = float(np.max(np.abs(audio)))
    audio_rms = float(np.sqrt(np.mean(audio ** 2)))

    print(
        f"VOICE AUDIO: duration={duration:.2f}s, "
        f"sample_rate={sample_rate}, "
        f"peak={audio_peak:.4f}, "
        f"rms={audio_rms:.4f}"
    )

    if duration < MIN_AUDIO_SECONDS:
        raise ValueError(
            "Please record at least 2 seconds of speech."
        )

    if duration > MAX_AUDIO_SECONDS:
        raise ValueError(
            "Please keep the recording under 15 seconds."
        )

    if not np.isfinite(audio).all():
        raise ValueError(
            "The recording contains invalid audio values."
        )

    # Convert NumPy audio to PyTorch tensor
    waveform = torch.from_numpy(audio.copy()).unsqueeze(0)

    # Resample to 16 kHz
    if sample_rate != SAMPLE_RATE:
        waveform = audio_functional.resample(
            waveform,
            orig_freq=sample_rate,
            new_freq=SAMPLE_RATE
        )

    # Generate speaker embedding
    model = get_voice_model()

    with torch.inference_mode():
        embedding = model.encode_batch(waveform)

    # Normalize embedding
    embedding = embedding.reshape(-1)

    embedding = torch.nn.functional.normalize(
        embedding,
        p=2,
        dim=0
    )

    return embedding.cpu().numpy().astype(np.float32)


# --------------------------------------------------
# COMPARE VOICE EMBEDDINGS
# --------------------------------------------------

def compare_voice_embeddings(first_embedding, second_embedding):

    first = np.asarray(
        first_embedding,
        dtype=np.float32
    ).reshape(-1)

    second = np.asarray(
        second_embedding,
        dtype=np.float32
    ).reshape(-1)

    if first.shape != second.shape or first.size != 192:
        raise ValueError("Invalid speaker embedding.")

    first_norm = np.linalg.norm(first)
    second_norm = np.linalg.norm(second)

    if first_norm == 0 or second_norm == 0:
        raise ValueError(
            "Cannot compare an empty voice embedding."
        )

    similarity = np.dot(first, second) / (
        first_norm * second_norm
    )

    return float(np.clip(similarity, -1.0, 1.0))


# --------------------------------------------------
# VOICE ENCRYPTION
# --------------------------------------------------

def get_voice_cipher():

    key = os.getenv("VOICE_ENCRYPTION_KEY")

    if not key:
        raise RuntimeError(
            "VOICE_ENCRYPTION_KEY is not configured."
        )

    return Fernet(key.encode())


def encrypt_embedding(embedding):

    embedding_bytes = np.asarray(
        embedding,
        dtype=np.float32
    ).tobytes()

    return get_voice_cipher().encrypt(embedding_bytes)


def decrypt_embedding(encrypted_embedding):

    decrypted_bytes = get_voice_cipher().decrypt(
        encrypted_embedding
    )

    return np.frombuffer(
        decrypted_bytes,
        dtype=np.float32
    ).copy()
