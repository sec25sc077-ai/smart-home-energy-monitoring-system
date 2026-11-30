"""Model 2 — XGBoost classifier for suspicious transaction patterns."""
from __future__ import annotations

import joblib
import numpy as np
import xgboost as xgb
from sklearn.metrics import (
    average_precision_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)

from app.ml.features import XGB_FEATURES


class XGBoostModel:
    name = "xgboost"
    version = "1.0.0"

    def __init__(self, threshold: float = 0.5, random_state: int = 42):
        self.threshold = threshold
        self.random_state = random_state
        self.features: list[str] = list(XGB_FEATURES)
        self.model: xgb.XGBClassifier | None = None
        self.metrics: dict = {}
        self.importance: dict[str, float] = {}

    def fit(
        self,
        X_train: np.ndarray,
        y_train: np.ndarray,
        X_val: np.ndarray | None = None,
        y_val: np.ndarray | None = None,
    ) -> "XGBoostModel":
        positives = max(int(y_train.sum()), 1)
        negatives = max(int(len(y_train) - positives), 1)
        self.model = xgb.XGBClassifier(
            n_estimators=400,
            max_depth=4,
            learning_rate=0.06,
            subsample=0.85,
            colsample_bytree=0.9,
            min_child_weight=2,
            reg_lambda=1.2,
            objective="binary:logistic",
            eval_metric="logloss",
            early_stopping_rounds=40 if X_val is not None else None,
            random_state=self.random_state,
            n_jobs=-1,
            tree_method="hist",
            scale_pos_weight=min(negatives / positives, 6.0),
        )
        fit_kwargs = {}
        if X_val is not None and y_val is not None and len(X_val) > 0:
            fit_kwargs["eval_set"] = [(X_val, y_val)]
            fit_kwargs["verbose"] = False
        self.model.fit(X_train, y_train, **fit_kwargs)
        booster = self.model.get_booster()
        gains = booster.get_score(importance_type="gain")
        total = sum(gains.values()) or 1.0
        self.importance = {
            self.features[int(key[1:])]: round(value / total, 4)
            for key, value in gains.items()
            if key.startswith("f") and key[1:].isdigit() and int(key[1:]) < len(self.features)
        }
        return self

    # ------------------------------------------------------------------ #
    def predict_proba(self, X: np.ndarray) -> np.ndarray:
        assert self.model is not None, "XGBoost model is not fitted"
        return self.model.predict_proba(X)[:, 1]

    def predict(self, X: np.ndarray) -> np.ndarray:
        return (self.predict_proba(X) >= self.threshold).astype(int)

    def contributions(self, row: np.ndarray) -> list[dict]:
        """Per-feature SHAP contributions for a single prediction."""
        if self.model is None:
            return []
        booster = self.model.get_booster()
        matrix = xgb.DMatrix(row.reshape(1, -1))
        contribs = booster.predict(matrix, pred_contribs=True)[0]
        pairs = list(zip(self.features, contribs[:-1]))
        pairs.sort(key=lambda item: abs(float(item[1])), reverse=True)
        return [
            {
                "feature": name,
                "contribution": round(float(value), 4),
                "direction": "increases risk" if value > 0 else "reduces risk",
            }
            for name, value in pairs[:6]
        ]

    # ------------------------------------------------------------------ #
    def evaluate(self, X_test: np.ndarray, y_test: np.ndarray) -> dict:
        probabilities = self.predict_proba(X_test)
        predictions = (probabilities >= self.threshold).astype(int)
        tn, fp, fn, tp = confusion_matrix(y_test, predictions, labels=[0, 1]).ravel()
        metrics = {
            "threshold": self.threshold,
            "samples": int(len(y_test)),
            "positives": int(y_test.sum()),
            "accuracy": round(float((tp + tn) / max(len(y_test), 1)), 4),
            "precision": round(float(precision_score(y_test, predictions, zero_division=0)), 4),
            "recall": round(float(recall_score(y_test, predictions, zero_division=0)), 4),
            "f1": round(float(f1_score(y_test, predictions, zero_division=0)), 4),
            "false_positive_rate": round(float(fp / max(fp + tn, 1)), 4),
            "false_negatives": int(fn),
            "roc_auc": round(float(roc_auc_score(y_test, probabilities)), 4)
            if len(set(y_test)) > 1
            else None,
            "pr_auc": round(float(average_precision_score(y_test, probabilities)), 4)
            if len(set(y_test)) > 1
            else None,
            "confusion_matrix": {
                "true_negative": int(tn),
                "false_positive": int(fp),
                "false_negative": int(fn),
                "true_positive": int(tp),
            },
        }
        self.metrics = metrics
        return metrics

    # ------------------------------------------------------------------ #
    def save(self, path: str) -> None:
        joblib.dump(
            {
                "model": self.model,
                "features": self.features,
                "threshold": self.threshold,
                "metrics": self.metrics,
                "importance": self.importance,
                "version": self.version,
            },
            path,
        )

    @classmethod
    def load(cls, path: str) -> "XGBoostModel":
        payload = joblib.load(path)
        instance = cls(threshold=payload.get("threshold", 0.5))
        instance.model = payload["model"]
        instance.features = payload.get("features", XGB_FEATURES)
        instance.metrics = payload.get("metrics", {})
        instance.importance = payload.get("importance", {})
        return instance
