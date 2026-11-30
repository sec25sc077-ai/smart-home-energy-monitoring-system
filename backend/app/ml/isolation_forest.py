"""Model 1 — Isolation Forest behavioural anomaly detection.

Calibration
-----------
``IsolationForest.decision_function`` (and ``score_samples``) produce unbounded
values whose scale depends on the training corpus. We keep the raw value and
additionally publish a **calibrated anomaly score in [0, 100]**, defined as the
percentile of the raw score within the training distribution:

    calibrated(x) = 100 * P_train(raw <= raw(x))

So a score of 95 means "more anomalous than 95% of the training corpus".
This is an anomaly ranking, NOT a probability of fraud and NOT evidence that
the transaction is illegal.
"""
from __future__ import annotations

from typing import Iterable

import joblib
import numpy as np
from sklearn.ensemble import IsolationForest

from app.ml.features import IF_FEATURES


class IsolationForestModel:
    name = "isolation_forest"
    version = "1.0.0"

    def __init__(self, contamination: float = 0.06, n_estimators: int = 240, random_state: int = 42):
        self.contamination = contamination
        self.n_estimators = n_estimators
        self.random_state = random_state
        self.model: IsolationForest | None = None
        self.features: list[str] = list(IF_FEATURES)
        self._calibration: np.ndarray | None = None
        self._train_mean: np.ndarray | None = None
        self._train_std: np.ndarray | None = None

    # ------------------------------------------------------------------ #
    def fit(self, X: np.ndarray) -> "IsolationForestModel":
        self.model = IsolationForest(
            n_estimators=self.n_estimators,
            contamination=self.contamination,
            random_state=self.random_state,
            n_jobs=-1,
            max_samples="auto",
        )
        self.model.fit(X)
        raw = -self.model.score_samples(X)
        self._calibration = np.sort(raw)
        self._train_mean = X.mean(axis=0)
        self._train_std = X.std(axis=0) + 1e-9
        return self

    def _raw(self, X: np.ndarray) -> np.ndarray:
        assert self.model is not None, "Isolation Forest is not fitted"
        return -self.model.score_samples(X)

    def score(self, X: np.ndarray) -> np.ndarray:
        """Calibrated anomaly score in [0, 100]."""
        raw = self._raw(X)
        if self._calibration is None or len(self._calibration) < 2:
            return np.full(len(raw), 50.0)
        percentile = np.searchsorted(self._calibration, raw, side="right") / len(self._calibration)
        return np.clip(percentile * 100.0, 0.0, 100.0)

    def predict(self, X: np.ndarray) -> np.ndarray:
        """-1 for anomaly, 1 for normal (scikit-learn convention)."""
        assert self.model is not None
        return self.model.predict(X)

    def explain_row(self, features: dict) -> list[dict]:
        """Rank the features by scaled deviation from the training baseline."""
        if self._train_mean is None:
            return []
        row = np.array([float(features.get(f, 0.0)) for f in self.features])
        deviation = np.abs(row - self._train_mean) / self._train_std
        order = np.argsort(deviation)[::-1][:5]
        return [
            {
                "feature": self.features[i],
                "value": round(float(row[i]), 4),
                "baseline": round(float(self._train_mean[i]), 4),
                "deviation_sigma": round(float(deviation[i]), 2),
            }
            for i in order
            if deviation[i] > 0.15
        ]

    # ------------------------------------------------------------------ #
    def save(self, path: str) -> None:
        joblib.dump(
            {
                "model": self.model,
                "calibration": self._calibration,
                "train_mean": self._train_mean,
                "train_std": self._train_std,
                "features": self.features,
                "contamination": self.contamination,
                "version": self.version,
            },
            path,
        )

    @classmethod
    def load(cls, path: str) -> "IsolationForestModel":
        payload = joblib.load(path)
        instance = cls(contamination=payload.get("contamination", 0.06))
        instance.model = payload["model"]
        instance._calibration = payload["calibration"]
        instance._train_mean = payload["train_mean"]
        instance._train_std = payload["train_std"]
        instance.features = payload.get("features", IF_FEATURES)
        return instance
