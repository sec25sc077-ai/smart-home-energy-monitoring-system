"""Model 5 (optional) — autoencoder reconstruction-error anomaly detection.

Kept deliberately separate from the primary detection pipeline. If PyTorch is
installed the experiment uses a real torch autoencoder; otherwise it falls back
to a scikit-learn MLP with a bottleneck layer (same autoencoding objective,
different runtime). The implementation actually used is reported in metrics.
"""
from __future__ import annotations

import importlib.util
from datetime import datetime, timezone

import joblib
import numpy as np
from sklearn.metrics import roc_auc_score
from sklearn.neural_network import MLPRegressor

from app.ml.features import IF_FEATURES


def torch_available() -> bool:
    return importlib.util.find_spec("torch") is not None


class AutoencoderModel:
    name = "autoencoder"
    version = "1.0.0"

    def __init__(self, threshold_percentile: float = 95.0, random_state: int = 42):
        self.threshold_percentile = threshold_percentile
        self.random_state = random_state
        self.features = list(IF_FEATURES)
        self.mean: np.ndarray | None = None
        self.scale: np.ndarray | None = None
        self.errors: np.ndarray | None = None
        self.threshold: float | None = None
        self.runtime = "sklearn-mlp"
        self.network = None
        self._torch_net = None

    # ------------------------------------------------------------------ #
    def _prepare(self, X: np.ndarray) -> np.ndarray:
        if self.mean is None:
            self.mean = X.mean(axis=0)
            self.scale = X.std(axis=0) + 1e-9
        return (X - self.mean) / self.scale

    def fit(self, X: np.ndarray, epochs: int = 60) -> "AutoencoderModel":
        Z = self._prepare(X)
        if torch_available():
            self._fit_torch(Z, epochs)
        else:
            self.network = MLPRegressor(
                hidden_layer_sizes=(16, 6, 16),
                activation="relu",
                solver="adam",
                max_iter=400,
                early_stopping=True,
                random_state=self.random_state,
            )
            self.network.fit(Z, Z)
        errors = self._reconstruction_error(Z)
        self.errors = np.sort(errors)
        self.threshold = float(np.percentile(errors, self.threshold_percentile))
        return self

    def _fit_torch(self, Z: np.ndarray, epochs: int) -> None:  # pragma: no cover - optional
        import torch
        from torch import nn

        self.runtime = "pytorch"
        torch.manual_seed(self.random_state)
        net = nn.Sequential(
            nn.Linear(Z.shape[1], 12), nn.ReLU(),
            nn.Linear(12, 5), nn.ReLU(),
            nn.Linear(5, 12), nn.ReLU(),
            nn.Linear(12, Z.shape[1]),
        )
        optimizer = torch.optim.Adam(net.parameters(), lr=1e-2)
        loss_fn = nn.MSELoss()
        tensor = torch.tensor(Z, dtype=torch.float32)
        net.train()
        for _ in range(epochs):
            optimizer.zero_grad()
            loss = loss_fn(net(tensor), tensor)
            loss.backward()
            optimizer.step()
        net.eval()
        self._torch_net = net
        self.network = None

    def _reconstruction_error(self, Z: np.ndarray) -> np.ndarray:
        if self._torch_net is not None:  # pragma: no cover - optional
            import torch

            with torch.no_grad():
                reconstructed = self._torch_net(torch.tensor(Z, dtype=torch.float32)).numpy()
        else:
            reconstructed = self.network.predict(Z)
        return np.mean((reconstructed - Z) ** 2, axis=1)

    # ------------------------------------------------------------------ #
    def score(self, X: np.ndarray) -> np.ndarray:
        """Calibrated reconstruction-error percentile in [0, 100]."""
        Z = (X - self.mean) / self.scale
        errors = self._reconstruction_error(Z)
        if self.errors is None or len(self.errors) < 2:
            return np.full(len(errors), 50.0)
        percentiles = np.searchsorted(self.errors, errors, side="right") / len(self.errors)
        return np.clip(percentiles * 100.0, 0.0, 100.0)

    def predict(self, X: np.ndarray) -> np.ndarray:
        Z = (X - self.mean) / self.scale
        return (self._reconstruction_error(Z) > (self.threshold or 0)).astype(int)

    def evaluate(self, X: np.ndarray, y: np.ndarray) -> dict:
        scores = self.score(X)
        flags = self.predict(X)
        tp = int(((flags == 1) & (y == 1)).sum())
        fp = int(((flags == 1) & (y == 0)).sum())
        fn = int(((flags == 0) & (y == 1)).sum())
        tn = int(((flags == 0) & (y == 0)).sum())
        precision = tp / max(tp + fp, 1)
        recall = tp / max(tp + fn, 1)
        return {
            "runtime": self.runtime,
            "torch_installed": torch_available(),
            "samples": int(len(y)),
            "threshold_percentile": self.threshold_percentile,
            "precision": round(precision, 4),
            "recall": round(recall, 4),
            "f1": round(2 * precision * recall / max(precision + recall, 1e-9), 4),
            "false_positive_rate": round(fp / max(fp + tn, 1), 4),
            "roc_auc": round(float(roc_auc_score(y, scores)), 4) if len(set(y)) > 1 else None,
            "confusion_matrix": {
                "true_negative": tn,
                "false_positive": fp,
                "false_negative": fn,
                "true_positive": tp,
            },
            "mean_score_normal": round(float(scores[y == 0].mean()), 2) if (y == 0).any() else None,
            "mean_score_suspicious": round(float(scores[y == 1].mean()), 2) if (y == 1).any() else None,
        }

    # ------------------------------------------------------------------ #
    def save(self, path: str) -> None:
        joblib.dump(
            {
                "network": self.network,
                "torch_state": self._torch_net.state_dict() if self._torch_net is not None else None,
                "features": self.features,
                "mean": self.mean,
                "scale": self.scale,
                "errors": self.errors,
                "threshold": self.threshold,
                "runtime": self.runtime,
                "version": self.version,
            },
            path,
        )

    @classmethod
    def load(cls, path: str) -> "AutoencoderModel":
        payload = joblib.load(path)
        instance = cls()
        instance.network = payload["network"]
        instance.features = payload.get("features", IF_FEATURES)
        instance.mean = payload["mean"]
        instance.scale = payload["scale"]
        instance.errors = payload["errors"]
        instance.threshold = payload["threshold"]
        instance.runtime = payload.get("runtime", "sklearn-mlp")
        return instance
